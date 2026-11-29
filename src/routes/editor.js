import { Router } from 'express';
import { pool, withTransaction } from '../db.js';
import { config } from '../config.js';
import { requireEditor } from '../middleware/requireEditor.js';
import { createRateLimiter, ipKey } from '../utils/rateLimit.js';
import { asyncRoute } from '../utils/asyncRoute.js';
import {
  assertBody, assertOnlyKeys, hasAny, text, oneOf, uuid,
  orderedIds, dateString, THEMES, STATUSES, LETTER_DESIGNS,
} from '../utils/validation.js';
import { badRequest, notFound } from '../utils/errors.js';
import {
  generateEditorToken, hashToken, tokenHint,
} from '../utils/tokens.js';
import { loadGiftBundle, giftPhotoCount } from '../services/gifts.js';
import { storageService } from '../services/storage.js';
import {
  mustOwn, reorderOwned, nextPosition,
} from './helpers.js';

export const editorRouter = Router();
editorRouter.use(requireEditor);

const writeLimiter = createRateLimiter({
  name: 'editor-write',
  windowMs: 60 * 1000,
  max: 180,
  keyBuilder: (req) => `${ipKey(req)}:${req.giftId}`,
});
editorRouter.use(writeLimiter);

const GIFT_FIELDS = [
  ['momName', 'mom_name', (v) => text(v, 'Имя мамы', 80, { allowNewlines: false })],
  ['senderName', 'sender_name', (v) => text(v, 'Имя отправителя', 80, { allowNewlines: false })],
  ['title', 'title', (v) => text(v, 'Заголовок', 140, { allowNewlines: false })],
  ['greeting', 'greeting', (v) => text(v, 'Вступительное поздравление', 4000)],
  ['finalMessage', 'final_message', (v) => text(v, 'Финальное послание', 4000)],
  ['theme', 'theme', (v) => oneOf(v, THEMES, 'тема')],
  ['status', 'status', (v) => oneOf(v, STATUSES, 'статус')],
];

// ── Основные данные подарка ────────────────────────────────────

editorRouter.get('/gift', asyncRoute(async (req, res) => {
  const bundle = await loadGiftBundle(req.giftId);
  if (!bundle) throw notFound('Подарок не найден');
  const hint = await pool.query('SELECT editor_token_hint FROM gifts WHERE id = $1', [req.giftId]);
  res.set('Cache-Control', 'no-store');
  return res.json({
    ...bundle,
    meta: {
      editorTokenHint: hint.rows[0].editor_token_hint,
      editorUrl: `${config.baseUrl}/editor/${req.editorToken}`,
      momUrl: `${config.baseUrl}/gift/${bundle.gift.publicSlug}`,
      publicUrl: `${config.baseUrl}/gift/${bundle.gift.publicSlug}`,
    },
  });
}));

editorRouter.patch('/gift', asyncRoute(async (req, res) => {
  const body = assertOnlyKeys(assertBody(req.body || {}), GIFT_FIELDS.map(([key]) => key));
  const assignments = [];
  const values = [req.giftId];
  for (const [key, column, parse] of GIFT_FIELDS) {
    if (!hasAny(body, [key])) continue;
    const value = parse(body[key]);
    if (value === undefined) continue;
    values.push(value);
    assignments.push(`${column} = $${values.length}`);
  }
  if (assignments.length) {
    await pool.query(
      `UPDATE gifts SET ${assignments.join(', ')}, updated_at = now() WHERE id = $1`,
      values,
    );
  }
  const bundle = await loadGiftBundle(req.giftId);
  const hint = await pool.query('SELECT editor_token_hint FROM gifts WHERE id = $1', [req.giftId]);
  return res.json({
    ...bundle,
    meta: {
      editorTokenHint: hint.rows[0].editor_token_hint,
      editorUrl: `${config.baseUrl}/editor/${req.editorToken}`,
      momUrl: `${config.baseUrl}/gift/${bundle.gift.publicSlug}`,
      publicUrl: `${config.baseUrl}/gift/${bundle.gift.publicSlug}`,
    },
  });
}));

editorRouter.delete('/gift', asyncRoute(async (req, res) => {
  const keys = await withTransaction(async (client) => {
    const result = await client.query('SELECT storage_key FROM photos WHERE gift_id = $1', [req.giftId]);
    await client.query('DELETE FROM gifts WHERE id = $1', [req.giftId]);
    return result.rows.map((row) => row.storage_key);
  });
  await storageService.removeMany(keys);
  return res.status(204).end();
}));

editorRouter.post('/gift/rotate-editor-token', asyncRoute(async (req, res) => {
  const token = generateEditorToken();
  await pool.query(
    'UPDATE gifts SET editor_token_hash = $1, editor_token_hint = $2, updated_at = now() WHERE id = $3',
    [hashToken(token), tokenHint(token), req.giftId],
  );
  return res.json({
    editorToken: token,
    editorUrl: `${config.baseUrl}/editor/${token}`,
    message: 'Старая ссылка редактора больше не действует.',
  });
}));

// ── Категории ─────────────────────────────────────────────────

editorRouter.post('/categories', asyncRoute(async (req, res) => {
  const body = assertOnlyKeys(assertBody(req.body || {}), ['title', 'description', 'coverPhotoId']);
  const title = text(body.title, 'Название категории', 120, { required: true, min: 1, allowNewlines: false });
  const description = text(body.description ?? '', 'Описание категории', 600);
  const coverPhotoId = hasAny(body, ['coverPhotoId'])
    ? await resolvePhotoId(req.giftId, body.coverPhotoId)
    : null;
  const result = await withTransaction(async (client) => {
    const position = await nextPosition(req.giftId, 'categories', client);
    const inserted = await client.query(
      `INSERT INTO categories (gift_id, title, description, cover_photo_id, position)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [req.giftId, title, description, coverPhotoId, position],
    );
    return inserted.rows[0];
  });
  return res.status(201).json({ category: await mapCategory(result) });
}));

editorRouter.patch('/categories/:id', asyncRoute(async (req, res) => {
  const id = uuid(req.params.id, 'идентификатор категории');
  const body = assertOnlyKeys(assertBody(req.body || {}), ['title', 'description', 'coverPhotoId']);
  const changes = [];
  const values = [];

  if (hasAny(body, ['title'])) {
    values.push(text(body.title, 'Название категории', 120, { required: true, min: 1, allowNewlines: false }));
    changes.push(`title = $${values.length}`);
  }
  if (hasAny(body, ['description'])) {
    values.push(text(body.description, 'Описание категории', 600));
    changes.push(`description = $${values.length}`);
  }
  if (hasAny(body, ['coverPhotoId'])) {
    if (body.coverPhotoId === null || body.coverPhotoId === '') {
      values.push(null);
    } else {
      const photoId = uuid(body.coverPhotoId, 'идентификатор фотографии');
      await mustOwn(req.giftId, 'photos', photoId);
      values.push(photoId);
    }
    changes.push(`cover_photo_id = $${values.length}`);
  }
  if (!changes.length) throw badRequest('Нет изменений');

  await withTransaction(async (client) => {
    await mustOwn(req.giftId, 'categories', id, client);
    await client.query(
      `UPDATE categories SET ${changes.join(', ')} WHERE id = $${changes.length + 1} AND gift_id = $${changes.length + 2}`,
      [...values, id, req.giftId],
    );
  });
  const result = await pool.query('SELECT * FROM categories WHERE id = $1', [id]);
  return res.json({ category: await mapCategory(result.rows[0]) });
}));

editorRouter.delete('/categories/:id', asyncRoute(async (req, res) => {
  const id = uuid(req.params.id, 'идентификатор категории');
  const result = await pool.query('DELETE FROM categories WHERE id = $1 AND gift_id = $2 RETURNING id', [id, req.giftId]);
  if (!result.rows[0]) throw notFound('Категория не найдена');
  return res.status(204).end();
}));

editorRouter.post('/categories/reorder', asyncRoute(async (req, res) => {
  const body = assertOnlyKeys(assertBody(req.body || {}), ['ids']);
  const ids = orderedIds(body.ids, 'список категорий');
  await withTransaction(async (client) => {
    await reorderOwned(req.giftId, 'categories', ids, client);
  });
  const result = await pool.query('SELECT * FROM categories WHERE gift_id = $1 ORDER BY position, created_at', [req.giftId]);
  return res.json({ categories: await Promise.all(result.rows.map(mapCategory)) });
}));

// ── Письма ────────────────────────────────────────────────────

editorRouter.post('/letters', asyncRoute(async (req, res) => {
  const body = assertOnlyKeys(assertBody(req.body || {}), ['title', 'body', 'design']);
  const title = text(body.title, 'Заголовок письма', 140, { required: true, min: 1, allowNewlines: false });
  const content = text(body.body ?? '', 'Текст письма', 8000);
  const design = oneOf(body.design ?? 'classic', LETTER_DESIGNS, 'оформление письма');
  const row = await withTransaction(async (client) => {
    const position = await nextPosition(req.giftId, 'letters', client);
    const result = await client.query(
      'INSERT INTO letters (gift_id, title, body, design, position) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [req.giftId, title, content, design, position],
    );
    return result.rows[0];
  });
  return res.status(201).json({ letter: mapLetter(row) });
}));

editorRouter.patch('/letters/:id', asyncRoute(async (req, res) => {
  const id = uuid(req.params.id, 'идентификатор письма');
  const body = assertOnlyKeys(assertBody(req.body || {}), ['title', 'body', 'design']);
  const changes = [];
  const values = [];
  if (hasAny(body, ['title'])) {
    values.push(text(body.title, 'Заголовок письма', 140, { required: true, min: 1, allowNewlines: false }));
    changes.push(`title = $${values.length}`);
  }
  if (hasAny(body, ['body'])) {
    values.push(text(body.body, 'Текст письма', 8000));
    changes.push(`body = $${values.length}`);
  }
  if (hasAny(body, ['design'])) {
    values.push(oneOf(body.design, LETTER_DESIGNS, 'оформление письма'));
    changes.push(`design = $${values.length}`);
  }
  if (!changes.length) throw badRequest('Нет изменений');
  const result = await withTransaction(async (client) => {
    await mustOwn(req.giftId, 'letters', id, client);
    const updated = await client.query(
      `UPDATE letters SET ${changes.join(', ')} WHERE id = $${changes.length + 1} AND gift_id = $${changes.length + 2} RETURNING *`,
      [...values, id, req.giftId],
    );
    return updated.rows[0];
  });
  return res.json({ letter: mapLetter(result) });
}));

editorRouter.delete('/letters/:id', asyncRoute(async (req, res) => {
  const id = uuid(req.params.id, 'идентификатор письма');
  const result = await pool.query('DELETE FROM letters WHERE id = $1 AND gift_id = $2 RETURNING id', [id, req.giftId]);
  if (!result.rows[0]) throw notFound('Письмо не найдено');
  return res.status(204).end();
}));

editorRouter.post('/letters/reorder', asyncRoute(async (req, res) => {
  const body = assertOnlyKeys(assertBody(req.body || {}), ['ids']);
  const ids = orderedIds(body.ids, 'список писем');
  await withTransaction(async (client) => reorderOwned(req.giftId, 'letters', ids, client));
  const result = await pool.query('SELECT * FROM letters WHERE gift_id = $1 ORDER BY position, created_at', [req.giftId]);
  return res.json({ letters: result.rows.map(mapLetter) });
}));

// ── Воспоминания ──────────────────────────────────────────────

editorRouter.post('/memories', asyncRoute(async (req, res) => {
  const body = assertOnlyKeys(assertBody(req.body || {}), ['title', 'story', 'date', 'photoId']);
  const title = text(body.title, 'Название воспоминания', 140, { required: true, min: 1, allowNewlines: false });
  const story = text(body.story ?? '', 'Описание воспоминания', 4000);
  const date = dateString(body.date, 'дата воспоминания');
  const photoId = await resolvePhotoId(req.giftId, body.photoId);
  const row = await withTransaction(async (client) => {
    const position = await nextPosition(req.giftId, 'memories', client);
    const result = await client.query(
      'INSERT INTO memories (gift_id, title, story, memory_date, photo_id, position) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *',
      [req.giftId, title, story, date, photoId, position],
    );
    return result.rows[0];
  });
  return res.status(201).json({ memory: mapMemory(row) });
}));

editorRouter.patch('/memories/:id', asyncRoute(async (req, res) => {
  const id = uuid(req.params.id, 'идентификатор воспоминания');
  const body = assertOnlyKeys(assertBody(req.body || {}), ['title', 'story', 'date', 'photoId']);
  const changes = [];
  const values = [];
  if (hasAny(body, ['title'])) {
    values.push(text(body.title, 'Название воспоминания', 140, { required: true, min: 1, allowNewlines: false }));
    changes.push(`title = $${values.length}`);
  }
  if (hasAny(body, ['story'])) {
    values.push(text(body.story, 'Описание воспоминания', 4000));
    changes.push(`story = $${values.length}`);
  }
  if (hasAny(body, ['date'])) {
    values.push(dateString(body.date, 'дата воспоминания'));
    changes.push(`memory_date = $${values.length}`);
  }
  if (hasAny(body, ['photoId'])) {
    values.push(await resolvePhotoId(req.giftId, body.photoId));
    changes.push(`photo_id = $${values.length}`);
  }
  if (!changes.length) throw badRequest('Нет изменений');
  const row = await withTransaction(async (client) => {
    await mustOwn(req.giftId, 'memories', id, client);
    const updated = await client.query(
      `UPDATE memories SET ${changes.join(', ')} WHERE id = $${changes.length + 1} AND gift_id = $${changes.length + 2} RETURNING *`,
      [...values, id, req.giftId],
    );
    return updated.rows[0];
  });
  return res.json({ memory: mapMemory(row) });
}));

editorRouter.delete('/memories/:id', asyncRoute(async (req, res) => {
  const id = uuid(req.params.id, 'идентификатор воспоминания');
  const result = await pool.query('DELETE FROM memories WHERE id = $1 AND gift_id = $2 RETURNING id', [id, req.giftId]);
  if (!result.rows[0]) throw notFound('Воспоминание не найдено');
  return res.status(204).end();
}));

editorRouter.post('/memories/reorder', asyncRoute(async (req, res) => {
  const body = assertOnlyKeys(assertBody(req.body || {}), ['ids']);
  const ids = orderedIds(body.ids, 'список воспоминаний');
  await withTransaction(async (client) => reorderOwned(req.giftId, 'memories', ids, client));
  const result = await pool.query('SELECT * FROM memories WHERE gift_id = $1 ORDER BY position, created_at', [req.giftId]);
  return res.json({ memories: result.rows.map(mapMemory) });
}));

// ── Вспомогательные функции ───────────────────────────────────

async function resolvePhotoId(giftId, value) {
  if (value === undefined || value === null || value === '') return null;
  const id = uuid(value, 'идентификатор фотографии');
  await mustOwn(giftId, 'photos', id);
  return id;
}

async function mapCategory(row) {
  let coverUrl = null;
  let coverKind = null;
  if (row.cover_photo_id) {
    const photo = await pool.query(
      'SELECT storage_key, kind FROM photos WHERE id = $1 AND gift_id = $2',
      [row.cover_photo_id, row.gift_id],
    );
    const found = photo.rows[0];
    if (found) {
      coverUrl = await storageService.getReadUrl(found.storage_key);
      coverKind = found.kind;
    }
  }
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    coverPhotoId: row.cover_photo_id,
    coverUrl,
    coverKind,
    position: row.position,
  };
}

function mapLetter(row) {
  return { id: row.id, title: row.title, body: row.body, design: row.design, position: row.position };
}

function mapMemory(row) {
  return {
    id: row.id,
    title: row.title,
    story: row.story,
    date: row.memory_date ? row.memory_date.toISOString().slice(0, 10) : null,
    photoId: row.photo_id,
    position: row.position,
  };
}
