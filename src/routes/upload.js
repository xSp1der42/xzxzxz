import { Router } from 'express';
import multer from 'multer';
import { pool, withTransaction } from '../db.js';
import { config } from '../config.js';
import { requireEditor } from '../middleware/requireEditor.js';
import { createRateLimiter, ipKey } from '../utils/rateLimit.js';
import { asyncRoute } from '../utils/asyncRoute.js';
import { badRequest, tooLarge } from '../utils/errors.js';
import { uuid, optionalText } from '../utils/validation.js';
import { randomKey } from '../utils/tokens.js';
import { processMedia, ALLOWED_UPLOAD_MIMES } from '../services/media.js';
import { storageService } from '../services/storage.js';
import { giftPhotoCount } from '../services/gifts.js';
import { mustOwn, nextPosition, parseCaptions } from './helpers.js';

export const uploadRouter = Router();
uploadRouter.use(requireEditor);

const uploadLimiter = createRateLimiter({
  name: 'upload',
  windowMs: 15 * 60 * 1000,
  max: 80,
  keyBuilder: (req) => `${ipKey(req)}:${req.giftId}`,
});

const multipart = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: Math.max(config.limits.maxUploadBytes, config.limits.maxVideoBytes),
    files: config.limits.maxFilesPerUpload,
    fields: 12,
    fieldSize: 8192,
  },
  fileFilter(req, file, callback) {
    if (ALLOWED_UPLOAD_MIMES.includes(String(file.mimetype).toLowerCase())) return callback(null, true);
    return callback(badRequest('Поддерживаются JPEG, PNG, WebP, GIF, MP4 и WebM'));
  },
});

uploadRouter.post('/photos/upload', uploadLimiter, multipart.array('files', config.limits.maxFilesPerUpload), asyncRoute(async (req, res) => {
  const files = req.files || [];
  if (!files.length) throw badRequest('Выберите хотя бы одну фотографию');

  let captions;
  try {
    captions = parseCaptions(req.body?.captions, files.length);
  } catch (error) {
    throw badRequest(error.message);
  }

  let categoryId = null;
  if (req.body?.categoryId) {
    categoryId = uuid(req.body.categoryId, 'идентификатор категории');
    await mustOwn(req.giftId, 'categories', categoryId);
  }

  const existing = await giftPhotoCount(req.giftId);
  if (existing + files.length > config.limits.maxPhotosPerGift) {
    throw tooLarge(`Можно загрузить не более ${config.limits.maxPhotosPerGift} фотографий на подарок`);
  }

  const uploadedKeys = [];
  const prepared = [];
  try {
    for (let index = 0; index < files.length; index += 1) {
      const file = files[index];
      const processed = await processMedia(file.buffer, file.mimetype);
      const key = randomKey(processed.kind, processed.mimeType);
      await storageService.put(key, processed.data, processed.mimeType);
      uploadedKeys.push(key);
      prepared.push({
        key,
        processed,
        caption: captions[index],
      });
    }
  } catch (error) {
    await storageService.removeMany(uploadedKeys);
    throw error;
  }

  try {
    const rows = await withTransaction(async (client) => {
      let position = await nextPosition(req.giftId, 'photos', client);
      const inserted = [];
      for (const item of prepared) {
        const result = await client.query(
          `INSERT INTO photos
             (gift_id, category_id, storage_key, mime_type, byte_size, width, height, caption, position, kind)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           RETURNING id, category_id, caption, width, height, position, created_at, kind`,
          [req.giftId, categoryId, item.key, item.processed.mimeType, item.processed.byteSize,
            item.processed.width, item.processed.height, item.caption, position, item.processed.kind],
        );
        inserted.push(result.rows[0]);
        position += 1;
      }
      return inserted;
    });

    const photos = await Promise.all(rows.map(async (row, index) => ({
      id: row.id,
      kind: row.kind,
      categoryId: row.category_id,
      url: await storageService.getReadUrl(prepared[index].key),
      mimeType: prepared[index].processed.mimeType,
      caption: row.caption,
      width: row.width,
      height: row.height,
      position: row.position,
      createdAt: row.created_at,
    })));
    return res.status(201).json({ photos });
  } catch (error) {
    await storageService.removeMany(uploadedKeys);
    throw error;
  }
}));

uploadRouter.patch('/photos/:id', asyncRoute(async (req, res) => {
  const id = uuid(req.params.id, 'идентификатор фотографии');
  const allowed = ['caption', 'categoryId'];
  const body = req.body || {};
  const unknown = Object.keys(body).filter((key) => !allowed.includes(key));
  if (unknown.length) throw badRequest(`Неизвестные поля: ${unknown.join(', ')}`);

  const changes = [];
  const values = [];
  if (Object.hasOwn(body, 'caption')) {
    values.push(optionalText(body.caption, 'Подпись', 300) ?? '');
    changes.push(`caption = $${values.length}`);
  }
  if (Object.hasOwn(body, 'categoryId')) {
    if (body.categoryId === null || body.categoryId === '') {
      values.push(null);
    } else {
      const categoryId = uuid(body.categoryId, 'идентификатор категории');
      await mustOwn(req.giftId, 'categories', categoryId);
      values.push(categoryId);
    }
    changes.push(`category_id = $${values.length}`);
  }
  if (!changes.length) throw badRequest('Нет изменений');

  const row = await withTransaction(async (client) => {
    await mustOwn(req.giftId, 'photos', id, client);
    const result = await client.query(
      `UPDATE photos SET ${changes.join(', ')} WHERE id = $${changes.length + 1} AND gift_id = $${changes.length + 2}
       RETURNING id, category_id, storage_key, mime_type, caption, width, height, position, created_at, kind`,
      [...values, id, req.giftId],
    );
    return result.rows[0];
  });

  return res.json({
    photo: {
      id: row.id,
      kind: row.kind,
      categoryId: row.category_id,
      url: await storageService.getReadUrl(row.storage_key),
      mimeType: row.mime_type,
      caption: row.caption,
      width: row.width,
      height: row.height,
      position: row.position,
      createdAt: row.created_at,
    },
  });
}));

uploadRouter.delete('/photos/:id', asyncRoute(async (req, res) => {
  const id = uuid(req.params.id, 'идентификатор фотографии');
  const row = await withTransaction(async (client) => {
    const found = await client.query('SELECT storage_key FROM photos WHERE id = $1 AND gift_id = $2', [id, req.giftId]);
    if (!found.rows[0]) throw badRequest('Фотография не найдена');
    await client.query('DELETE FROM photos WHERE id = $1 AND gift_id = $2', [id, req.giftId]);
    return found.rows[0];
  });
  await storageService.remove(row.storage_key);
  return res.status(204).end();
}));

uploadRouter.post('/photos/reorder', asyncRoute(async (req, res) => {
  const body = req.body || {};
  if (Object.keys(body).some((key) => key !== 'ids')) throw badRequest('Некорректные поля');
  if (!Array.isArray(body.ids) || !body.ids.length || body.ids.length > 1000) throw badRequest('Некорректный список');
  const ids = body.ids.map((item) => uuid(item, 'идентификатор фотографии'));
  if (new Set(ids).size !== ids.length) throw badRequest('Список содержит повторы');

  await withTransaction(async (client) => {
    const check = await client.query(
      'SELECT COUNT(*)::int AS count FROM photos WHERE gift_id = $1 AND id = ANY($2::uuid[])',
      [req.giftId, ids],
    );
    if (check.rows[0].count !== ids.length) throw badRequest('Одна из фотографий не найдена');
    await client.query(
      `UPDATE photos SET position = data.ord - 1
       FROM (SELECT * FROM unnest($2::uuid[]) WITH ORDINALITY AS t(id, ord)) AS data
       WHERE photos.gift_id = $1 AND photos.id = data.id`,
      [req.giftId, ids],
    );
  });

  const result = await pool.query('SELECT * FROM photos WHERE gift_id = $1 ORDER BY position, created_at', [req.giftId]);
  const photos = await Promise.all(result.rows.map(async (item) => ({
    id: item.id,
    kind: item.kind,
    categoryId: item.category_id,
    url: await storageService.getReadUrl(item.storage_key),
    mimeType: item.mime_type,
    caption: item.caption,
    width: item.width,
    height: item.height,
    position: item.position,
    createdAt: item.created_at,
  })));
  return res.json({ photos });
}));
