import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from '../src/db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const schemaPath = path.resolve(__dirname, '..', 'db', 'schema.sql');

try {
  const sql = await fs.readFile(schemaPath, 'utf8');
  await pool.query(sql);
  const { rows } = await pool.query("SELECT to_regclass('public.gifts') IS NOT NULL AS ok");
  if (!rows[0].ok) throw new Error('Таблица gifts не создана');
  console.log('Миграция MOMENTO выполнена: схема актуальна.');
} catch (error) {
  console.error('Ошибка миграции:', error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
