import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import compression from 'compression';
import { config } from './config.js';
import { pool } from './db.js';
import { securityHeaders } from './middleware/security.js';
import { notFoundHandler, errorHandler } from './middleware/errorHandler.js';
import { publicRouter } from './routes/public.js';
import { editorRouter } from './routes/editor.js';
import { uploadRouter } from './routes/upload.js';
import { storageService, serveLocalMedia } from './services/storage.js';
import { createRateLimiter, ipKey } from './utils/rateLimit.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(securityHeaders);
app.use(compression());

// Подарки и редактор — личные ссылки: поисковикам не нужны ни страницы, ни API.
app.use(['/gift', '/editor', '/api/public/gifts'], (req, res, next) => {
  res.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  return next();
});
app.use(express.json({ limit: '64kb', strict: true }));

const globalLimiter = createRateLimiter({
  name: 'global',
  windowMs: 15 * 60 * 1000,
  max: 600,
  keyBuilder: ipKey,
});
app.use('/api', globalLimiter);

app.use('/api', publicRouter);
app.use('/api/editor', editorRouter);
app.use('/api/editor', uploadRouter);

app.get('/api/media/:key', serveLocalMedia);

// Статика: cache только неизменные ассеты, HTML — без кэша.
app.use(express.static(config.publicDir, {
  index: false,
  dotfiles: 'deny',
  maxAge: { '/assets': '7d', '/css': '1h', '/js': '1h' },
  setHeaders(res, filePath) {
    if (filePath.endsWith('.html')) res.set('Cache-Control', 'no-store');
    if (path.basename(filePath) === 'print.html') {
      // В это окно редактор передаёт уже собранный HTML со встроенными
      // стилями и скриптами. Основной CSP заблокировал бы их как inline.
      res.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
      res.set('Content-Security-Policy', [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com data:",
        "img-src 'self' data: blob: *",
        "media-src 'self' blob: data:",
        "connect-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'self'",
      ].join('; '));
    }
  },
}));

const sendPage = (file) => async (req, res, next) => {
  try {
    const content = await fs.readFile(path.join(config.publicDir, file), 'utf8');
    res.set('Cache-Control', 'no-store');
    return res.type('html').send(content);
  } catch (error) {
    return next(error);
  }
};

app.get('/', sendPage('index.html'));
app.get('/editor/:token', sendPage('editor.html'));
app.get('/gift/:slug', sendPage('gift.html'));

app.use(notFoundHandler);
app.use(errorHandler);

async function start() {
  await storageService.init();
  const result = await pool.query('SELECT 1 AS ok');
  if (!result.rows[0]?.ok) throw new Error('База данных недоступна');
  app.listen(config.port, () => {
    console.log(`MOMENTO запущен: ${config.baseUrl} (порт ${config.port})`);
    console.log(`Хранилище: ${storageService.driver}`);
  });
}

start().catch((error) => {
  console.error('Не удалось запустить MOMENTO:', error);
  process.exit(1);
});

export { app };
