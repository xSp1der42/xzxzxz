import { badRequest } from './errors.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[A-Za-z0-9_-]{12,32}$/;

export const THEMES = new Set(['rose', 'cream', 'garden', 'vintage', 'minimal']);
export const LETTER_DESIGNS = new Set(['classic', 'rose', 'vintage', 'airy']);
export const STATUSES = new Set(['draft', 'published', 'hidden']);

function cleanText(value, { label, max, min = 0, required = false, allowNewlines = true }) {
  if (value === undefined || value === null) {
    if (required) throw badRequest(`Поле «${label}» обязательно`);
    return '';
  }
  if (typeof value !== 'string') throw badRequest(`Поле «${label}» должно быть строкой`);
  // Удаляем управляющие символы, кроме перевода строки и табуляции.
  const cleaned = value
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim();
  if (cleaned.length > max) throw badRequest(`Поле «${label}» слишком длинное (максимум ${max})`);
  if (required && cleaned.length < min) throw badRequest(`Поле «${label}» слишком короткое`);
  if (!allowNewlines && cleaned.includes('\n')) throw badRequest(`Поле «${label}» не должно содержать переводов строки`);
  return cleaned;
}

export function text(value, label, max = 500, options = {}) {
  return cleanText(value, { label, max, ...options });
}

export function optionalText(value, label, max = 500, options = {}) {
  if (value === undefined) return undefined;
  return cleanText(value, { label, max, ...options });
}

export function oneOf(value, allowed, label) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !allowed.has(value)) {
    throw badRequest(`Недопустимое значение поля «${label}»`);
  }
  return value;
}

export function boolean(value, label) {
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') throw badRequest(`Поле «${label}» должно быть логическим`);
  return value;
}

export function uuid(value, label = 'Идентификатор') {
  if (typeof value !== 'string' || !UUID_RE.test(value)) throw badRequest(`Некорректный ${label}`);
  return value;
}

export function slug(value, label = 'Ссылка') {
  if (typeof value !== 'string' || !SLUG_RE.test(value)) throw badRequest(`Некорректная ${label}`);
  return value;
}

export function dateString(value, label = 'Дата') {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw badRequest(`Некорректная ${label}`);
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw badRequest(`Некорректная ${label}`);
  }
  return value;
}

export function orderedIds(value, label = 'Список') {
  if (!Array.isArray(value) || value.length === 0 || value.length > 1000) {
    throw badRequest(`Некорректный ${label}`);
  }
  const ids = value.map((item) => uuid(item, `элемент ${label}`));
  if (new Set(ids).size !== ids.length) throw badRequest(`${label} содержит повторы`);
  return ids;
}

export function assertBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('Требуется JSON-объект');
  return body;
}

export function assertOnlyKeys(body, allowed) {
  const unknown = Object.keys(body).filter((key) => !allowed.includes(key));
  if (unknown.length) throw badRequest(`Неизвестные поля: ${unknown.join(', ')}`);
  return body;
}

export function hasAny(obj, keys) {
  return keys.some((key) => Object.prototype.hasOwnProperty.call(obj, key));
}
