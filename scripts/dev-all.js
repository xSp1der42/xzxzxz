/**
 * Локальный запуск «всё в одном»: встроенный PostgreSQL + приложение.
 * Данные сохраняются в .data/pg, фото — в .data/media.
 * Запуск: npm run dev:all
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';

const root = path.resolve(import.meta.dirname, '..');
const dataDir = path.join(root, '.data', 'pg');
const mediaDir = path.join(root, '.data', 'media');
const dbPort = 55432;
const port = Number.parseInt(process.env.PORT || '3000', 10);

await fs.mkdir(path.dirname(dataDir), { recursive: true });
await fs.mkdir(mediaDir, { recursive: true });

const initialized = await fs.stat(path.join(dataDir, 'PG_VERSION')).then(() => true).catch(() => false);

const postgres = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'momento',
  password: 'momento',
  port: dbPort,
  persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
  autoRehydrateSymlinks: true,
  onLog: (message) => {
    if (String(message).includes('ready to accept')) console.log('[postgres] готов');
  },
  onError: (message) => console.error('[postgres]', message),
});

if (!initialized) {
  console.log('[postgres] первичная инициализация…');
  await postgres.initialise();
}
await postgres.start();

const admin = new pg.Client({
  host: '127.0.0.1', port: dbPort, user: 'momento', password: 'momento', database: 'postgres',
});
await admin.connect();
const exists = await admin.query("SELECT 1 FROM pg_database WHERE datname = 'momento'");
if (!exists.rowCount) await admin.query('CREATE DATABASE momento OWNER momento');
await admin.end();

process.env.PORT = String(port);
// Render сам передаёт адрес сервиса — ссылки в подарках будут вести на него.
process.env.APP_BASE_URL = process.env.RENDER_EXTERNAL_HOSTNAME
  ? `https://${process.env.RENDER_EXTERNAL_HOSTNAME}`
  : (process.env.APP_BASE_URL || `http://localhost:${port}`);
process.env.DATABASE_URL = `postgres://momento:momento@127.0.0.1:${dbPort}/momento`;
process.env.STORAGE_DRIVER = 'local';
process.env.STORAGE_LOCAL_DIR = mediaDir;
process.env.MEDIA_SIGNING_SECRET = process.env.MEDIA_SIGNING_SECRET || 'local-dev-signing-secret';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'local-dev-session-secret';

const schema = await fs.readFile(path.join(root, 'db', 'schema.sql'), 'utf8');
const setup = new pg.Client({ connectionString: process.env.DATABASE_URL });
await setup.connect();
await setup.query(schema);
await setup.end();
console.log('[postgres] схема актуальна');

await import('../src/server.js');

const shutdown = async () => {
  console.log('\n[momento] остановка…');
  try { await postgres.stop(); } catch { /* уже остановлен */ }
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
