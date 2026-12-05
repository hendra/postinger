import type { MiddlewareHandler } from 'hono';
import { checkRateLimit, pruneRateLimitBuckets, rateLimitKey } from '../lib/rate-limit';
import type { AppEnv } from '../types';

export function userRateLimit(name: string, limit: number, windowMs: number): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const user = c.get('user');
    const id = user?.id ?? c.req.header('cf-connecting-ip') ?? 'anon';
    const result = checkRateLimit(rateLimitKey([name, id]), limit, windowMs);
    c.header('X-RateLimit-Limit', String(limit));
    c.header('X-RateLimit-Remaining', String(result.remaining));
    c.header('X-RateLimit-Reset', String(Math.ceil(result.resetAt / 1000)));
    pruneRateLimitBuckets();
    if (!result.ok) {
      return c.json({ error: 'Terlalu banyak permintaan. Coba lagi sebentar lagi.' }, 429);
    }
    await next();
  };
}
