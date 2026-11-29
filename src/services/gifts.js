import { pool } from '../db.js';
import { storageService } from './storage.js';

const mapGift = (row) => ({
  id: row.id,
  publicSlug: row.public_slug,
  status: row.status,
  momName: row.mom_name,
  senderName: row.sender_name,
  title: row.title,
  greeting: row.greeting,
  finalMessage: row.final_message,
  theme: row.theme,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

/**
 * Загружает полный комплект данных подарка и превращает storage_key
 * во временные подписанные URL. executor позволяет делать это в транзакции.
 */
export async function loadGiftBundle(giftId, executor = pool) {
  const [giftResult, categoryResult, photoResult, letterResult, memoryResult] = await Promise.all([
    executor.query('SELECT * FROM gifts WHERE id = $1', [giftId]),
    executor.query('SELECT * FROM categories WHERE gift_id = $1 ORDER BY position, created_at', [giftId]),
    executor.query('SELECT * FROM photos WHERE gift_id = $1 ORDER BY position, created_at', [giftId]),
    executor.query('SELECT * FROM letters WHERE gift_id = $1 ORDER BY position, created_at', [giftId]),
    executor.query('SELECT * FROM memories WHERE gift_id = $1 ORDER BY position, created_at', [giftId]),
  ]);

  const giftRow = giftResult.rows[0];
  if (!giftRow) return null;

  const photos = await Promise.all(photoResult.rows.map(async (row) => ({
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
  })));

  const photoById = new Map(photos.map((photo) => [photo.id, photo]));
  const urlForPhoto = (id) => (id ? photoById.get(id)?.url || null : null);

  const categories = categoryResult.rows.map((row) => {
    const cover = row.cover_photo_id ? photoById.get(row.cover_photo_id) : null;
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      coverPhotoId: row.cover_photo_id,
      coverUrl: cover?.url || null,
      coverKind: cover?.kind || null,
      position: row.position,
    };
  });

  const letters = letterResult.rows.map((row) => ({
    id: row.id,
    title: row.title,
    body: row.body,
    design: row.design,
    position: row.position,
  }));

  const memories = memoryResult.rows.map((row) => ({
    id: row.id,
    title: row.title,
    story: row.story,
    date: row.memory_date ? row.memory_date.toISOString().slice(0, 10) : null,
    photoId: row.photo_id,
    photoUrl: urlForPhoto(row.photo_id),
    photoKind: row.photo_id ? photoById.get(row.photo_id)?.kind || null : null,
    position: row.position,
  }));

  return { gift: mapGift(giftRow), categories, photos, letters, memories };
}

export function publicBundle(bundle) {
  const { gift } = bundle;
  return {
    gift: {
      momName: gift.momName,
      senderName: gift.senderName,
      title: gift.title,
      greeting: gift.greeting,
      finalMessage: gift.finalMessage,
      theme: gift.theme,
      createdAt: gift.createdAt,
    },
    categories: bundle.categories,
    photos: bundle.photos,
    letters: bundle.letters,
    memories: bundle.memories,
  };
}

export async function touchGift(giftId, executor = pool) {
  await executor.query('UPDATE gifts SET updated_at = now() WHERE id = $1', [giftId]);
}

export async function giftPhotoCount(giftId, executor = pool) {
  const result = await executor.query('SELECT COUNT(*)::int AS count FROM photos WHERE gift_id = $1', [giftId]);
  return result.rows[0].count;
}
