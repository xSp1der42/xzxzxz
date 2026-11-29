/**
 * Локальные проверки без PostgreSQL: токены, валидация, обработка изображений,
 * подписанные URL локального хранилища, rate limiter и XSS-безопасный рендерер.
 * Запуск: npm run test:unit
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import sharp from 'sharp';

const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'momento-test-'));
process.env.STORAGE_DRIVER = 'local';
process.env.STORAGE_LOCAL_DIR = tempDir;
process.env.MEDIA_SIGNING_SECRET = 'test-secret-for-unit-tests';

const { generateEditorToken, generatePublicSlug, hashToken, safeHashEquals, signMediaKey, randomKey } = await import('../src/utils/tokens.js');
const validation = await import('../src/utils/validation.js');
const { processImage } = await import('../src/services/images.js');
const { processMedia } = await import('../src/services/media.js');
const { storageService, serveLocalMedia } = await import('../src/services/storage.js');
const { createRateLimiter } = await import('../src/utils/rateLimit.js');
const { errorHandler, notFoundHandler } = await import('../src/middleware/errorHandler.js');

test('токены редактора криптографически случайные и не последовательные', () => {
  const tokens = Array.from({ length: 200 }, () => generateEditorToken());
  assert.equal(new Set(tokens).size, 200);
  tokens.forEach((token) => assert.match(token, /^[A-Za-z0-9_-]{43}$/));
  const slugs = Array.from({ length: 200 }, () => generatePublicSlug());
  assert.equal(new Set(slugs).size, 200);
  slugs.forEach((slug) => assert.match(slug, /^[A-Za-z0-9_-]{16}$/));
  assert.equal(hashToken(tokens[0]).length, 64);
  assert.ok(safeHashEquals(hashToken(tokens[0]), hashToken(tokens[0])));
  assert.ok(!safeHashEquals(hashToken(tokens[0]), hashToken(tokens[1])));
  assert.match(randomKey(), /^[0-9a-f-]{36}\.webp$/);
  assert.match(randomKey('gif', 'image/gif'), /^[0-9a-f-]{36}\.gif$/);
  assert.match(randomKey('video', 'video/mp4'), /^[0-9a-f-]{36}\.mp4$/);
  assert.match(randomKey('video', 'video/webm'), /^[0-9a-f-]{36}\.webm$/);
});

test('валидация отклоняет некорректные данные', () => {
  assert.equal(validation.text('  Мама\r\n', 'Имя', 80), 'Мама');
  assert.throws(() => validation.text('a'.repeat(81), 'Имя', 80));
  assert.throws(() => validation.text(42, 'Имя', 80));
  assert.throws(() => validation.oneOf('evil', validation.THEMES, 'тема'));
  assert.equal(validation.dateString('2024-02-29'), '2024-02-29');
  assert.throws(() => validation.dateString('2023-02-29'));
  assert.throws(() => validation.uuid('not-a-uuid'));
  const id = crypto.randomUUID();
  assert.equal(validation.orderedIds([id])[0], id);
  assert.throws(() => validation.orderedIds([id, id]));
  assert.equal(validation.text('a\u0000b', 'Тест', 20), 'ab');
});

test('обработчик изображений проверяет реальный формат и нормализует в WebP', async () => {
  const source = await sharp({
    create: { width: 3000, height: 1200, channels: 3, background: '#e9c4ca' },
  }).jpeg().toBuffer();
  const result = await processImage(source, 'image/jpeg');
  assert.equal(result.mimeType, 'image/webp');
  assert.equal(result.width, 2400);
  assert.equal(result.height, 960);
  const metadata = await sharp(result.data).metadata();
  assert.equal(metadata.format, 'webp');

  await assert.rejects(() => processImage(source, 'image/png'), /не соответствует/);
  await assert.rejects(() => processImage(Buffer.from('<svg onload="alert(1)"/>'), 'image/png'), /корректным изображением/);
  await assert.rejects(() => processImage(Buffer.alloc(20), 'image/jpeg'), /корректным изображением/);
});

test('GIF остаётся анимированным, а видео сохраняется без перекодирования', async () => {
  const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64');
  const gifResult = await processMedia(gif, 'image/gif');
  assert.equal(gifResult.kind, 'gif');
  assert.equal(gifResult.mimeType, 'image/gif');
  assert.equal(gifResult.extension, 'gif');
  assert.equal(gifResult.width, 1);
  assert.deepEqual(gifResult.data, gif, 'байты GIF должны сохраняться как есть');

  const mp4 = Buffer.alloc(32);
  mp4.write('ftypisom', 4, 'ascii');
  const mp4Result = await processMedia(mp4, 'video/mp4');
  assert.equal(mp4Result.kind, 'video');
  assert.equal(mp4Result.mimeType, 'video/mp4');
  assert.equal(mp4Result.extension, 'mp4');
  assert.deepEqual(mp4Result.data, mp4);

  const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(20)]);
  const webmResult = await processMedia(webm, 'video/webm');
  assert.equal(webmResult.extension, 'webm');
  assert.equal(webmResult.kind, 'video');

  await assert.rejects(() => processMedia(Buffer.from('GIF89a-not-really'), 'image/gif'), /GIF/);
  await assert.rejects(() => processMedia(mp4, 'video/webm'), /не соответствует/);
  await assert.rejects(() => processMedia(gif, 'image/png'), /не соответствует|Неподдерживаемый/);
  await assert.rejects(() => processMedia(Buffer.from('<svg/>'), 'image/svg+xml'), /Поддерживаются/);
});

test('локальное хранилище выдаёт подписанные URL и проверяет подпись', async () => {
  await storageService.init();
  const key = randomKey();
  const payload = Buffer.from('test-image');
  await storageService.put(key, payload);
  const url = await storageService.getReadUrl(key);
  assert.match(url, /^\/api\/media\/[0-9a-f-]{36}\.webp\?exp=\d+&sig=/);

  const app = express();
  app.get('/api/media/:key', serveLocalMedia);
  app.use(notFoundHandler);
  app.use(errorHandler);
  const server = app.listen(0);
  const port = server.address().port;
  try {
    const ok = await fetch(`http://127.0.0.1:${port}${url}`);
    assert.equal(ok.status, 200);
    assert.deepEqual(Buffer.from(await ok.arrayBuffer()), payload);
    const parsed = new URL(url, 'http://localhost');
    const originalSig = parsed.searchParams.get('sig');
    parsed.searchParams.set('sig', originalSig.slice(0, -1) + (originalSig.at(-1) === 'a' ? 'b' : 'a'));
    const bad = await fetch(`http://127.0.0.1:${port}${parsed.pathname}${parsed.search}`);
    assert.equal(bad.status, 403);
    const old = url.replace(/exp=(\d+)/, 'exp=1');
    const expired = await fetch(`http://127.0.0.1:${port}${old}`);
    assert.equal(expired.status, 403);
    const expected = signMediaKey(key, 123, 'test-secret-for-unit-tests');
    assert.ok(expected.length > 20);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  await storageService.remove(key);
});

test('rate limiter блокирует запросы сверх лимита', () => {
  const limiter = createRateLimiter({ name: 'test', windowMs: 60_000, max: 2, keyBuilder: () => 'same' });
  const res = { set() {} };
  const run = () => new Promise((resolve) => limiter({ ip: '1', ...res }, res, (error) => resolve(error)));
  return (async () => {
    assert.equal(await run(), undefined);
    assert.equal(await run(), undefined);
    const error = await run();
    assert.equal(error?.status, 429);
  })();
});

test('рендерер подарка экранирует пользовательский текст и не создаёт HTML-инъекций', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  dom.window.HTMLMediaElement.prototype.pause = () => {};
  global.window = dom.window;
  global.document = dom.window.document;
  global.Node = dom.window.Node;
  const { renderGift } = await import('../public/js/gift-render.js');

  const attack = '<img src=x onerror="window.PWNED=1"><script>window.PWNED=1</script>';
  const handle = renderGift(document.getElementById('root'), {
    gift: {
      momName: attack, title: 'Тест', greeting: attack, finalMessage: attack,
      senderName: 'Саша', theme: 'garden',
    },
    categories: [{ id: 'c1', title: attack, description: attack, coverUrl: '', coverPhotoId: null }],
    photos: [
      { id: 'p1', categoryId: 'c1', url: '/assets/demo-1.svg', caption: attack, kind: 'image' },
      { id: 'p2', categoryId: 'c1', url: '/media/demo.gif', caption: 'Гифка', kind: 'gif' },
      { id: 'p3', categoryId: 'c1', url: '/media/demo.mp4', caption: 'Видео', kind: 'video', mimeType: 'video/mp4' },
    ],
    letters: [{ id: 'l1', title: attack, body: attack, design: 'classic' }],
    memories: [{ id: 'm1', title: attack, story: attack, date: '2024-01-01', photoUrl: '' }],
  }, { preview: true, showMusic: false });

  assert.equal(dom.window.PWNED, undefined);
  assert.equal(document.querySelectorAll('img[onerror]').length, 0);
  assert.equal(document.querySelectorAll('script').length, 0);
  assert.ok(document.querySelector('.gift-page').textContent.includes(attack));
  assert.equal(document.querySelector('.gift-page').dataset.theme, 'garden');
  assert.equal(document.querySelectorAll('.envelope').length, 1);
  assert.equal(document.querySelectorAll('.gift-photo video').length, 1, 'видео должно быть настоящим <video>');
  assert.equal(document.querySelectorAll('.gift-photo img[src$=".gif"]').length, 1, 'GIF должен остаться изображением');
  assert.equal(document.querySelectorAll('.media-badge-gif').length, 1);
  assert.equal(document.querySelectorAll('.media-badge-video').length, 1);

  const videoFigure = [...document.querySelectorAll('.gift-photo')]
    .find((node) => node.dataset.kind === 'video');
  videoFigure.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  assert.ok(document.querySelector('.lightbox .media-video[controls]'), 'в просмотре видео должно быть с управлением');
  document.querySelector('.lb-close').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  assert.ok(!document.querySelector('.lightbox').classList.contains('open'));

  const envelope = document.querySelector('.envelope');
  envelope.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  assert.ok(document.querySelector('.letter-content').classList.contains('open'));
  handle.destroy();
});

test('редактор загружается без ошибок и переключает все панели', async () => {
  const { JSDOM } = await import('jsdom');
  const html = await fs.readFile(new URL('../public/editor.html', import.meta.url), 'utf8');
  const dom = new JSDOM(html, { url: 'http://localhost:3000/editor/test-token' });
  dom.window.scrollTo = () => {};
  dom.window.HTMLMediaElement.prototype.pause = () => {};
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  dom.window.HTMLDialogElement.prototype.close = function () { this.open = false; };
  const bundle = {
    gift: {
      id: '11111111-1111-4111-8111-111111111111',
      publicSlug: 'testslug1234567890',
      status: 'draft',
      momName: 'Анна', senderName: 'Саша', title: 'Тест',
      greeting: 'Привет', finalMessage: 'Пока', theme: 'rose',
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    },
    categories: [], photos: [], letters: [], memories: [],
    meta: {
      editorTokenHint: 'test',
      editorUrl: 'http://localhost:3000/editor/test-token',
      momUrl: 'http://localhost:3000/gift/testslug1234567890',
      publicUrl: 'http://localhost:3000/gift/testslug1234567890',
    },
  };
  const previous = {
    window: global.window, document: global.document, Node: global.Node,
    Event: global.Event, FormData: global.FormData, Blob: global.Blob,
    history: global.history, fetch: global.fetch,
  };
  global.window = dom.window;
  global.document = dom.window.document;
  global.Node = dom.window.Node;
  global.Event = dom.window.Event;
  global.FormData = dom.window.FormData;
  global.Blob = dom.window.Blob;
  global.history = dom.window.history;
  global.fetch = async () => ({
    status: 200,
    ok: true,
    headers: { get: () => 'application/json' },
    json: async () => bundle,
    text: async () => JSON.stringify(bundle),
  });

  try {
    await import(new URL('../public/js/editor.js?editor-regression', import.meta.url).href);
    await new Promise((resolve) => setTimeout(resolve, 120));

    const doc = dom.window.document;
    assert.deepEqual([...doc.querySelectorAll('.toast.error')].map((node) => node.textContent), []);
    assert.match(doc.querySelector('#status-info').textContent, /Черновик/);
    assert.equal(doc.querySelector('#draft-btn').disabled, true);
    assert.equal(doc.querySelector('#public-link').textContent, bundle.meta.momUrl);
    assert.ok(doc.querySelector('#download-offline'));
    assert.ok(doc.querySelector('#print-pdf'));

    for (const [panel, title] of [
      ['photos', 'Фото, GIF и видео'],
      ['letters', 'Письма'],
      ['memories', 'Воспоминания'],
      ['design', 'Оформление'],
      ['access', 'Доступ и ссылки'],
      ['preview', 'Предпросмотр'],
    ]) {
      doc.querySelector(`.editor-nav [data-panel="${panel}"]`).dispatchEvent(
        new dom.window.MouseEvent('click', { bubbles: true }),
      );
      assert.ok(doc.querySelector(`#panel-${panel}`).classList.contains('active'), `панель ${panel} не открылась`);
      assert.equal(doc.querySelector('#panel-title').textContent, title);
    }

    // Кнопки «добавить» не должны передавать событие клика как существующую запись.
    for (const [buttonId, expected] of [
      ['add-category', 'Новая категория'],
      ['add-letter', 'Новое письмо'],
      ['add-memory', 'Новое воспоминание'],
    ]) {
      doc.querySelector(`#${buttonId}`).dispatchEvent(
        new dom.window.MouseEvent('click', { bubbles: true }),
      );
      assert.equal(doc.querySelector('#modal-heading').textContent, expected);
    }
  } finally {
    Object.assign(global, previous);
  }
});

test('офлайн-экспорт создаёт HTML, который открывается без сайта', async () => {
  const { JSDOM } = await import('jsdom');
  const { buildOfflineGift } = await import('../public/js/offline-export.js');
  const source = async (name) => fs.readFile(new URL(`../public/${name}`, import.meta.url), 'utf8');
  const bundle = {
    gift: {
      id: '11111111-1111-4111-8111-111111111111',
      publicSlug: 'testslug1234567890', status: 'published',
      momName: 'Анна', senderName: 'Саша', title: 'Тестовый подарок',
      greeting: 'Привет, мама', finalMessage: 'С любовью', theme: 'rose',
    },
    categories: [],
    photos: [{ id: '1', url: 'http://localhost:3000/api/media/photo.webp', kind: 'image', caption: 'Фото' }],
    letters: [{ id: '1', title: 'Письмо', body: 'Текст письма', design: 'classic' }],
    memories: [],
  };
  const previous = { fetch: global.fetch, FileReader: global.FileReader };
  global.fetch = async (path) => {
    if (String(path).endsWith('.css') || String(path).endsWith('.js')) {
      return { ok: true, text: async () => source(String(path).replace(/^\//, '')) };
    }
    return {
      ok: true,
      blob: async () => new Blob([Buffer.from('fake-image')], { type: 'image/png' }),
    };
  };
  global.FileReader = class {
    readAsDataURL(blob) {
      blob.arrayBuffer().then((buffer) => {
        this.result = `data:${blob.type};base64,${Buffer.from(buffer).toString('base64')}`;
        this.onload?.();
      });
    }
  };

  try {
    const { html, filename, mediaCount } = await buildOfflineGift(bundle);
    assert.equal(filename, 'momento-Анна.html');
    assert.equal(mediaCount, 1);
    assert.match(html, /<style>/);
    assert.match(html, /@media print/);
    assert.match(html, /offline-print-button/);
    assert.match(html, /data:image\/png;base64,/);

    const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'file:///momento.html' });
    const doc = dom.window.document;
    assert.match(doc.querySelector('.gift-hero h1').textContent, /Тестовый подарок/);
    assert.match(doc.querySelector('.gift-photo img').getAttribute('src'), /^data:image\/png;base64,/);

    doc.querySelector('.envelope').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    assert.ok(doc.querySelector('.letter-content').classList.contains('open'));
  } finally {
    Object.assign(global, previous);
  }
});

test.after(async () => {
  await fs.rm(tempDir, { recursive: true, force: true });
});
