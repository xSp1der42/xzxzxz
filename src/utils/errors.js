export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.details = details;
  }
}

export const badRequest = (message = 'Некорректный запрос', details) => new HttpError(400, message, details);
export const unauthorized = (message = 'Недостаточно прав') => new HttpError(401, message);
export const forbidden = (message = 'Доступ запрещён') => new HttpError(403, message);
export const notFound = (message = 'Не найдено') => new HttpError(404, message);
export const conflict = (message = 'Конфликт') => new HttpError(409, message);
export const tooLarge = (message = 'Превышен лимит') => new HttpError(413, message);
export const tooMany = (message = 'Слишком много запросов') => new HttpError(429, message);
