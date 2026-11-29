import crypto from 'node:crypto';
import { pool } from '../db.js';
import { unauthorized } from '../utils/errors.js';
import { hashToken, safeHashEquals } from '../utils/tokens.js';
import { asyncRoute } from '../utils/asyncRoute.js';

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const DUMMY_HASH = crypto.createHash('sha256').update('invalid-token').digest('hex');

/**
 * Проверяет токен редактора на КАЖДЫЙ запрос к защищённому API.
 * В базе хранится только SHA-256 хеш токена; публичная ссылка здесь не работает.
 */
export const requireEditor = asyncRoute(async (req, res, next) => {
  const header = req.get('authorization') || '';
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  if (!match || !TOKEN_RE.test(match[1])) throw unauthorized('Токен редактора не предоставлен');

  const token = match[1];
  const providedHash = hashToken(token);
  const result = await pool.query(
    'SELECT id, editor_token_hash, status FROM gifts WHERE editor_token_hash = $1',
    [providedHash],
  );
  const row = result.rows[0];
  const valid = row ? safeHashEquals(row.editor_token_hash, providedHash) : safeHashEquals(DUMMY_HASH, providedHash);
  if (!row || !valid) throw unauthorized('Неверный или отозванный токен редактора');

  req.giftId = row.id;
  req.giftStatus = row.status;
  req.editorToken = token;
  return next();
});
