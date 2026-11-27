import { readSessionCookie } from '../shared/utils/session-cookie.js';
import type { Request, Response, NextFunction } from 'express';
import { createHash } from 'node:crypto';
import { AppError } from '../shared/errors/AppError.js';

/**
 * Who a request counts against: the signed-in session when there is one (so many staff behind one hospital router or
 * proxy do not share a single limit), otherwise the network address.
 */
export function sessionOrIp(req: Request): string {
  const header = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  const cookie = readSessionCookie(req);
  const token = header || cookie;
  return token ? `s:${createHash('sha256').update(token).digest('hex').slice(0, 24)}` : `ip:${req.ip}`;
}
/** Login attempts count per username (password guessing), not per hospital network. */
export function loginName(req: Request): string {
  const name = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase().slice(0, 80) : '';
  return name ? `u:${name}` : `ip:${req.ip}`;
}

type Bucket = { windowStarted: number; count: number };
const buckets = new Map<string, Bucket>();

export function rateLimit(options: { windowMs: number; max: number; keyPrefix: string; key?: (req: Request) => string }) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const key = `${options.keyPrefix}:${options.key ? options.key(req) : req.ip}`;
    let bucket = buckets.get(key);
    if (!bucket || now - bucket.windowStarted >= options.windowMs) {
      if (buckets.size >= 10000) {
        for (const [bucketKey, value] of buckets) if (now - value.windowStarted >= options.windowMs) buckets.delete(bucketKey);
      }
      if (!buckets.has(key) && buckets.size >= 10000) { next(new AppError('Too many requests. Please try again later.', 429, 'RATE_LIMITED')); return; }
      bucket = { windowStarted: now, count: 0 };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    if (bucket.count > options.max) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((options.windowMs - (now - bucket.windowStarted)) / 1000))));
      next(new AppError('Too many requests. Please try again later.', 429, 'RATE_LIMITED'));
      return;
    }
    next();
  };
}
