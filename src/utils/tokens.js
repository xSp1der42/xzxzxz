import crypto from 'node:crypto';

/** Криптографически стойкий токен редактора: 32 случайных байта, base64url. */
export function generateEditorToken() {
  return crypto.randomBytes(32).toString('base64url');
}

/** Короткий публичный идентификатор: 12 случайных байт, base64url. */
export function generatePublicSlug() {
  return crypto.randomBytes(12).toString('base64url');
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

export function tokenHint(token) {
  return token.slice(0, 6);
}

/** Сравнение хешей в постоянное время (защита от timing-атак). */
export function safeHashEquals(a, b) {
  const left = Buffer.from(String(a), 'utf8');
  const right = Buffer.from(String(b), 'utf8');
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

const EXTENSION_BY_KIND = {
  image: 'webp',
  gif: 'gif',
  video: 'mp4',
};

/** Ключ объекта всегда случайный; расширение определяется типом контента. */
export function randomKey(kind = 'image', mimeType = '') {
  let extension = EXTENSION_BY_KIND[kind] || 'webp';
  if (kind === 'video' && mimeType === 'video/webm') extension = 'webm';
  return `${crypto.randomUUID()}.${extension}`;
}

/** HMAC для временных URL локального хранилища. */
export function signMediaKey(key, expiresAt, secret) {
  return crypto.createHmac('sha256', secret).update(`${key}.${expiresAt}`).digest('base64url');
}
