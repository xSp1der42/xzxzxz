import { tooMany } from './errors.js';

/**
 * ПростойInMemory rate limiter для одного процесса (VPS / один контейнер).
 * Ключ может быть по IP, по токену или комбинированным.
 */
export function createRateLimiter({ windowMs, max, keyBuilder, name = 'global', skipSuccessfulRequests = false }) {
  const hits = new Map();
  let lastCleanup = Date.now();

  function cleanup(now) {
    if (now - lastCleanup < windowMs) return;
    lastCleanup = now;
    for (const [key, value] of hits) {
      if (value.resetAt <= now) hits.delete(key);
    }
  }

  return function rateLimit(req, res, next) {
    const now = Date.now();
    cleanup(now);
    const key = `${name}:${keyBuilder ? keyBuilder(req) : req.ip}`;
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    const remaining = Math.max(0, max - entry.count);

    if (entry.count > max) {
      res.set('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
      res.set('X-RateLimit-Limit', String(max));
      res.set('X-RateLimit-Remaining', '0');
      return next(tooMany('Слишком много запросов. Попробуйте позже.'));
    }

    res.set('X-RateLimit-Limit', String(max));
    res.set('X-RateLimit-Remaining', String(remaining));

    if (skipSuccessfulRequests) {
      const originalEnd = res.end;
      res.end = function patchedEnd(...args) {
        if (res.statusCode < 400) entry.count -= 1;
        return originalEnd.apply(this, args);
      };
    }
    return next();
  };
}

export const ipKey = (req) => req.ip || req.socket?.remoteAddress || 'unknown';
