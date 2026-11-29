import { pool } from '../db.js';
import { notFound } from '../utils/errors.js';

const TABLE_COLUMNS = new Set(['categories', 'photos', 'letters', 'memories']);

/** Проверяет, что запись существует и принадлежит текущему подарку. */
export async function mustOwn(giftId, table, id, executor = pool) {
  if (!TABLE_COLUMNS.has(table)) throw new Error('Unknown table');
  const result = await executor.query(`SELECT id FROM ${table} WHERE id = $1 AND gift_id = $2`, [id, giftId]);
  if (!result.rows[0]) throw notFound('Запись не найдена');
  return result.rows[0];
}

/** Переставляет записи, выставляя position по порядку переданных id. */
export async function reorderOwned(giftId, table, ids, executor = pool) {
  if (!TABLE_COLUMNS.has(table)) throw new Error('Unknown table');
  const check = await executor.query(
    `SELECT COUNT(*)::int AS count FROM ${table} WHERE gift_id = $1 AND id = ANY($2::uuid[])`,
    [giftId, ids],
  );
  if (check.rows[0].count !== ids.length) throw notFound('Одна из записей не найдена');
  await executor.query(
    `UPDATE ${table} SET position = data.ord - 1
     FROM (SELECT * FROM unnest($2::uuid[]) WITH ORDINALITY AS t(id, ord)) AS data
     WHERE ${table}.gift_id = $1 AND ${table}.id = data.id`,
    [giftId, ids],
  );
}

export async function nextPosition(giftId, table, executor = pool) {
  if (!TABLE_COLUMNS.has(table)) throw new Error('Unknown table');
  const result = await executor.query(
    `SELECT COALESCE(MAX(position) + 1, 0)::int AS position FROM ${table} WHERE gift_id = $1`,
    [giftId],
  );
  return result.rows[0].position;
}

export function parseCaptions(raw, count) {
  if (raw === undefined) return Array.from({ length: count }, () => '');
  let parsed = raw;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      throw new Error('Некорректный формат подписей');
    }
  }
  if (!Array.isArray(parsed) || parsed.length !== count || parsed.some((item) => typeof item !== 'string')) {
    throw new Error('Некорректный формат подписей');
  }
  if (parsed.some((item) => item.length > 300)) throw new Error('Подпись слишком длинная');
  return parsed.map((item) => item.trim().replace(/\r\n?/g, '\n'));
}
