/**
 * End-to-end проверка REST API на реальном PostgreSQL (embedded binary).
 * Запуск: npm run test:integration
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import sharp from 'sharp';

const root = path.resolve(import.meta.dirname, '..');
const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'momento-pg-'));
const mediaDir = await fs.mkdtemp(path.join(os.tmpdir(), 'momento-media-'));
const port = 43000 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${port}`;
const gifBuffer = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64');
function mp4Buffer() {
  const buffer = Buffer.alloc(32);
  buffer.write('ftypisom', 4, 'ascii');
  return buffer;
}

const postgres = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'postgres',
  password: 'password',
  port: port + 1,
  persistent: false,
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
  onLog: () => {},
  onError: () => {},
  autoRehydrateSymlinks: true,
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function request(url, options = {}) {
  const response = await fetch(`${base}${url}`, options);
  const text = await response.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: response.status, body };
}

function auth(token, method = 'GET', body) {
  return {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  };
}

let firstToken;
let secondToken;
let slug;
let uploadedPhotoId;

try {
  console.log('[test] запуск PostgreSQL…');
  await postgres.initialise();
  await postgres.start();
  await postgres.createDatabase('momento_test');
  console.log('[test] PostgreSQL готов');

  process.env.DATABASE_URL = `postgres://postgres:password@127.0.0.1:${port + 1}/momento_test`;
  process.env.PORT = String(port);
  process.env.APP_BASE_URL = base;
  process.env.STORAGE_DRIVER = 'local';
  process.env.STORAGE_LOCAL_DIR = mediaDir;
  process.env.MEDIA_SIGNING_SECRET = 'integration-test-secret';

  const schema = await fs.readFile(path.join(root, 'db', 'schema.sql'), 'utf8');
  const setupClient = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await setupClient.connect();
  await setupClient.query(schema);
  await setupClient.end();
  console.log('[test] схема примена');

  await import('../src/server.js');
  console.log('[test] модуль сервера загружен');
  let ready = false;
  for (let i = 0; i < 80; i += 1) {
    try {
      const response = await fetch(`${base}/`);
      if (response.ok) { ready = true; break; }
    } catch { /* сервер ещё стартует */ }
    await sleep(100);
  }
  assert.ok(ready, 'сервер не запустился');

  // Страница печати должна отдаваться со своим CSP: встроенный рендерер
  // подарка, переданный через postMessage, не должен блокироваться basic CSP.
  const printResponse = await fetch(`${base}/print.html`);
  const printHtml = await printResponse.text();
  assert.equal(printResponse.status, 200);
  assert.match(printHtml, /momento-print:html/);
  assert.match(printHtml, /momento-print:ready/);
  assert.match(
    printResponse.headers.get('content-security-policy') || '',
    /script-src 'self' 'unsafe-inline'/,
    'у страницы печати должен быть CSP с разрешёнными встроенными скриптами',
  );

  // 1. Создание двух независимых подарков.
  const created = await request('/api/gifts', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ momName: 'Анна', senderName: 'Саша', title: 'Для мамы' }),
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  firstToken = created.body.editorToken;
  slug = created.body.gift.publicSlug;
  assert.match(firstToken, /^[A-Za-z0-9_-]{43}$/);

  const second = await request('/api/gifts', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  });
  assert.equal(second.status, 201);
  secondToken = second.body.editorToken;

  // 2. Неавторизованный доступ запрещён.
  assert.equal((await request('/api/editor/gift')).status, 401);
  assert.equal((await request('/api/editor/gift', auth(slug))).status, 401, 'публичная ссылка не должна открывать редактор');
  assert.equal((await request('/api/editor/gift', auth(firstToken.slice(0, -1) + 'x'))).status, 401);

  // 3. Черновик не виден публично.
  assert.equal((await request(`/api/public/gifts/${slug}`)).status, 404);

  // 4. Изоляция подарков.
  const own = await request('/api/editor/gift', auth(firstToken));
  assert.equal(own.status, 200);
  const ownId = own.body.gift.id;
  const other = await request('/api/editor/gift', auth(secondToken));
  assert.notEqual(other.body.gift.id, ownId);

  // 4b. Новый подарок сразу содержит редактируемые тексты-примеры.
  assert.ok(own.body.gift.title.length > 0, 'заголовок-пример должен быть создан');
  assert.match(own.body.gift.greeting, /Мама/);
  assert.match(own.body.gift.finalMessage, /Спасибо/);
  assert.equal(own.body.categories.length, 3);
  assert.equal(own.body.letters.length, 3);
  assert.equal(own.body.memories.length, 2);
  assert.ok(own.body.letters.every((item) => item.body.length > 0), 'письма-примеры должны быть непустыми');

  // 5. Обновление и сохранение данных.
  const patched = await request('/api/editor/gift', auth(firstToken, 'PATCH', {
    greeting: 'Мама, спасибо за всё <script>alert(1)</script>',
    finalMessage: 'С любовью, всегда',
    theme: 'garden',
  }));
  assert.equal(patched.status, 200);
  assert.equal(patched.body.gift.theme, 'garden');
  assert.equal((await request('/api/editor/gift', auth(secondToken))).body.gift.theme, 'rose');
  assert.equal((await request('/api/editor/gift', auth(firstToken, 'PATCH', { theme: 'evil' }))).status, 400);

  // 6. Категории.
  const category = await request('/api/editor/categories', auth(firstToken, 'POST', {
    title: 'Детство', description: 'Самые первые годы',
  }));
  assert.equal(category.status, 201, JSON.stringify(category.body));
  const categoryId = category.body.category.id;
  assert.equal((await request('/api/editor/categories', auth(secondToken, 'POST', { title: 'Чужое' }))).status, 201);
  assert.equal((await request(`/api/editor/categories/${categoryId}`, auth(secondToken, 'PATCH', { title: 'Взлом' }))).status, 404);

  // 7. Загрузка настоящего изображения.
  const image = await sharp({ create: { width: 640, height: 480, channels: 3, background: '#e9c4ca' } }).jpeg().toBuffer();
  const formData = new FormData();
  formData.append('files', new Blob([image], { type: 'image/jpeg' }), 'family.jpg');
  formData.append('categoryId', categoryId);
  formData.append('captions', JSON.stringify(['Наша фотография']));
  const upload = await fetch(`${base}/api/editor/photos/upload`, {
    method: 'POST', headers: { Authorization: `Bearer ${firstToken}` }, body: formData,
  });
  const uploadBody = await upload.json();
  assert.equal(upload.status, 201, JSON.stringify(uploadBody));
  uploadedPhotoId = uploadBody.photos[0].id;
  assert.match(uploadBody.photos[0].url, /exp=\d+&sig=/);

  const badForm = new FormData();
  badForm.append('files', new Blob(['<svg/>'], { type: 'image/svg+xml' }), 'bad.svg');
  const badUpload = await fetch(`${base}/api/editor/photos/upload`, {
    method: 'POST', headers: { Authorization: `Bearer ${firstToken}` }, body: badForm,
  });
  assert.equal(badUpload.status, 400);

  // 7b. Пользовательские GIF и видео загружаются отдельно от изображений.
  const mediaForm = new FormData();
  mediaForm.append('files', new Blob([gifBuffer], { type: 'image/gif' }), 'family.gif');
  mediaForm.append('files', new Blob([mp4Buffer()], { type: 'video/mp4' }), 'family.mp4');
  mediaForm.append('captions', JSON.stringify(['Гифка', 'Видео']));
  const mediaUpload = await fetch(`${base}/api/editor/photos/upload`, {
    method: 'POST', headers: { Authorization: `Bearer ${firstToken}` }, body: mediaForm,
  });
  const mediaBody = await mediaUpload.json();
  assert.equal(mediaUpload.status, 201, JSON.stringify(mediaBody));
  assert.equal(mediaBody.photos.length, 2);
  assert.equal(mediaBody.photos[0].kind, 'gif');
  assert.equal(mediaBody.photos[0].mimeType, 'image/gif');
  assert.equal(mediaBody.photos[1].kind, 'video');
  assert.equal(mediaBody.photos[1].mimeType, 'video/mp4');
  assert.match(mediaBody.photos[1].url, /\.mp4\?exp=\d+&sig=/);

  // 8. Обложка категории, письма, воспоминания, порядок.
  assert.equal((await request(`/api/editor/categories/${categoryId}`, auth(firstToken, 'PATCH', {
    coverPhotoId: uploadedPhotoId,
  }))).status, 200);
  const letter = await request('/api/editor/letters', auth(firstToken, 'POST', {
    title: 'Письмо', body: 'Дорогая мама…', design: 'rose',
  }));
  assert.equal(letter.status, 201);
  const memory = await request('/api/editor/memories', auth(firstToken, 'POST', {
    title: 'Первый день',
    story: 'Мы смеялись весь день',
    date: '2019-06-01',
    photoId: uploadedPhotoId,
  }));
  assert.equal(memory.status, 201, JSON.stringify(memory.body));
  assert.equal((await request('/api/editor/memories', auth(firstToken, 'POST', {
    title: 'Плохая дата', date: '2023-02-29',
  }))).status, 400);
  assert.equal((await request('/api/editor/letters/reorder', auth(firstToken, 'POST', {
    ids: ['00000000-0000-4000-8000-000000000000'],
  }))).status, 404);

  // 9. Активация ссылки для мамы, личный API и запрет индексации.
  assert.equal((await request('/api/editor/gift', auth(firstToken, 'PATCH', { status: 'published' }))).status, 200);
  for (const path of [`/gift/${slug}`, `/api/public/gifts/${slug}`, `/editor/${firstToken}`]) {
    const response = await fetch(`${base}${path}`);
    assert.match(response.headers.get('x-robots-tag') || '', /noindex/, `нет noindex у ${path}`);
  }
  const publicGift = await request(`/api/public/gifts/${slug}`);
  assert.equal(publicGift.status, 200, JSON.stringify(publicGift.body));
  assert.equal(publicGift.body.gift.momName, 'Анна');
  assert.match(publicGift.body.gift.greeting, /Мама/);
  assert.equal(publicGift.body.photos.length, 3);
  assert.deepEqual(
    publicGift.body.photos.map((item) => item.kind).sort(),
    ['gif', 'image', 'video'],
  );
  assert.equal(
    publicGift.body.categories.find((item) => item.id === categoryId).coverPhotoId,
    uploadedPhotoId,
  );
  assert.equal(publicGift.body.letters.length, 4);
  assert.equal(publicGift.body.memories.length, 3);
  assert.ok(!JSON.stringify(publicGift.body).includes('editorToken'));
  assert.ok(!JSON.stringify(publicGift.body).includes('editor_token_hash'));
  assert.equal((await request('/api/public/gifts/aaaaaaaaaaaaaaaa')).status, 404);
  assert.equal((await request(`/api/public/gifts/${slug}%27%20OR%201%3D1`)).status, 404);

  // 10. Скрытие.
  assert.equal((await request('/api/editor/gift', auth(firstToken, 'PATCH', { status: 'hidden' }))).status, 200);
  assert.equal((await request(`/api/public/gifts/${slug}`)).status, 404);
  assert.equal((await request('/api/editor/gift', auth(firstToken, 'PATCH', { status: 'published' }))).status, 200);

  // 11. Ротация токена редактора.
  const rotated = await request('/api/editor/gift/rotate-editor-token', auth(firstToken, 'POST', {}));
  assert.equal(rotated.status, 200);
  assert.notEqual(rotated.body.editorToken, firstToken);
  assert.equal((await request('/api/editor/gift', auth(firstToken))).status, 401);
  assert.equal((await request('/api/editor/gift', auth(rotated.body.editorToken))).status, 200);
  firstToken = rotated.body.editorToken;

  // 12. Удаление подарка вместе с фото.
  const filesBefore = (await fs.readdir(mediaDir)).length;
  assert.ok(filesBefore >= 3, 'должны быть созданы фото, GIF и видео');
  const deleteRequest = await fetch(`${base}/api/editor/gift`, { method: 'DELETE', headers: { Authorization: `Bearer ${firstToken}` } });
  assert.equal(deleteRequest.status, 204);
  assert.equal((await request('/api/editor/gift', auth(firstToken))).status, 401);
  assert.equal((await request(`/api/public/gifts/${slug}`)).status, 404);
  await sleep(300);
  const filesAfter = (await fs.readdir(mediaDir)).length;
  assert.equal(filesAfter, 0);

  // 13. Второй подарок остался нетронутым.
  assert.equal((await request('/api/editor/gift', auth(secondToken))).status, 200);

  console.log('Интеграционные проверки пройдены: API, изоляция, токены, загрузка, публикация, удаление.');
} catch (error) {
  console.error('Интеграционная проверка не пройдена:', error);
  process.exitCode = 1;
} finally {
  try {
    const { pool } = await import('../src/db.js');
    await pool.end();
  } catch { /* пул не создавался */ }
  try { await postgres.stop(); } catch { /* уже остановлен */ }
  await fs.rm(dataDir, { recursive: true, force: true });
  await fs.rm(mediaDir, { recursive: true, force: true });
  process.exit(process.exitCode || 0);
}
