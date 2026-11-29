import { Router } from 'express';
import { pool, withTransaction } from '../db.js';
import { config } from '../config.js';
import { loadGiftBundle, publicBundle } from '../services/gifts.js';
import {
  STARTER_GIFT, STARTER_CATEGORIES, STARTER_LETTERS, STARTER_MEMORIES,
} from '../services/starterContent.js';
import { generateEditorToken, generatePublicSlug, hashToken, tokenHint } from '../utils/tokens.js';
import { createRateLimiter, ipKey } from '../utils/rateLimit.js';
import { asyncRoute } from '../utils/asyncRoute.js';
import { assertBody, assertOnlyKeys, text } from '../utils/validation.js';
import { notFound } from '../utils/errors.js';

export const publicRouter = Router();

const createLimiter = createRateLimiter({
  name: 'create-gift',
  windowMs: 60 * 60 * 1000,
  max: 30,
  keyBuilder: ipKey,
});
const readLimiter = createRateLimiter({
  name: 'public-read',
  windowMs: 15 * 60 * 1000,
  max: 180,
  keyBuilder: ipKey,
});

/** Создание нового подарка. Токен редактора возвращается один раз. */
publicRouter.post('/gifts', createLimiter, asyncRoute(async (req, res) => {
  const body = assertOnlyKeys(assertBody(req.body || {}), [
    'momName', 'senderName', 'title', 'greeting', 'finalMessage',
  ]);
  const momName = text(body.momName ?? '', 'Имя мамы', 80, { allowNewlines: false });
  const senderName = text(body.senderName ?? '', 'Имя отправителя', 80, { allowNewlines: false });
  const title = text(body.title ?? STARTER_GIFT.title, 'Заголовок', 140, { allowNewlines: false });
  const greeting = text(body.greeting ?? STARTER_GIFT.greeting, 'Поздравление', 4000);
  const finalMessage = text(body.finalMessage ?? STARTER_GIFT.finalMessage, 'Финальное послание', 4000);

  const editorToken = generateEditorToken();
  const publicSlug = generatePublicSlug();
  const gift = await withTransaction(async (client) => {
    const result = await client.query(
      `INSERT INTO gifts
         (public_slug, editor_token_hash, editor_token_hint, mom_name, sender_name, title, greeting, final_message)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, public_slug, status, created_at`,
      [publicSlug, hashToken(editorToken), tokenHint(editorToken), momName, senderName,
        title, greeting, finalMessage],
    );
    const created = result.rows[0];

    // Готовые тексты и разделы — только примеры. Всё можно переписать или удалить.
    for (const [index, category] of STARTER_CATEGORIES.entries()) {
      await client.query(
        'INSERT INTO categories (gift_id, title, description, position) VALUES ($1, $2, $3, $4)',
        [created.id, category.title, category.description, index],
      );
    }
    for (const [index, letter] of STARTER_LETTERS.entries()) {
      await client.query(
        'INSERT INTO letters (gift_id, title, body, design, position) VALUES ($1, $2, $3, $4, $5)',
        [created.id, letter.title, letter.body, letter.design, index],
      );
    }
    for (const [index, memory] of STARTER_MEMORIES.entries()) {
      await client.query(
        'INSERT INTO memories (gift_id, title, story, position) VALUES ($1, $2, $3, $4)',
        [created.id, memory.title, memory.story, index],
      );
    }
    return created;
  });

  res.status(201).json({
    gift: {
      id: gift.id,
      publicSlug: gift.public_slug,
      status: gift.status,
      createdAt: gift.created_at,
    },
    editorToken,
    editorUrl: `${config.baseUrl}/editor/${editorToken}`,
    // publicUrl оставлен для совместимости; в интерфейсе это «ссылка для мамы».
    momUrl: `${config.baseUrl}/gift/${publicSlug}`,
    publicUrl: `${config.baseUrl}/gift/${publicSlug}`,
  });
}));

/** Чтение по ссылке для мамы: только подарки с активной ссылкой и whitelist полей. */
publicRouter.get('/public/gifts/:slug', readLimiter, asyncRoute(async (req, res) => {
  const slug = req.params.slug;
  if (!/^[A-Za-z0-9_-]{12,32}$/.test(slug)) throw notFound('Подарок не найден');

  const result = await pool.query(
    "SELECT id FROM gifts WHERE public_slug = $1 AND status = 'published'",
    [slug],
  );
  const row = result.rows[0];
  if (!row) throw notFound('Подарок не найден или скрыт');

  const bundle = await loadGiftBundle(row.id);
  if (!bundle) throw notFound('Подарок не найден');

  res.set('Cache-Control', 'no-store');
  return res.json(publicBundle(bundle));
}));
