import { HttpError } from '../utils/errors.js';

function isMulterError(error) {
  return error?.name === 'MulterError';
}

export function notFoundHandler(req, res) {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'Маршрут не найден' });
  }
  return res.status(404).type('html').send('<!doctype html><html><head><meta charset="utf-8"><title>Страница не найдена</title></head><body style="font-family:sans-serif;padding:3rem"><h1>Страница не найдена</h1><a href="/">На главную</a></body></html>');
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(error, req, res, next) {
  let status = 500;
  let message = 'Внутренняя ошибка сервера';
  let details;

  if (error instanceof HttpError) {
    status = error.status;
    message = error.message;
    details = error.details;
  } else if (isMulterError(error)) {
    status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    message = error.code === 'LIMIT_FILE_SIZE'
      ? 'Файл слишком большой'
      : error.code === 'LIMIT_FILE_COUNT'
        ? 'Слишком много файлов за одну загрузку'
        : 'Ошибка загрузки файла';
  } else if (error?.code === '23505') {
    status = 409;
    message = 'Такая запись уже существует';
  } else if (error?.code === '22P02') {
    status = 400;
    message = 'Некорректный формат идентификатора';
  }

  if (status >= 500) console.error('[error]', req.method, req.originalUrl, error);

  if (res.headersSent) return;
  if (req.path.startsWith('/api/')) {
    return res.status(status).json({ error: message, ...(details ? { details } : {}) });
  }
  return res.status(status).type('text').send(message);
}
