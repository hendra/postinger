import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from '../types';
import { problemResponse } from '../lib/problem-details';

export interface KeyRateLimitOptions {
  limit?: number;
  windowSeconds?: number;
}

/**
 * Shared per-agent-token fixed-window rate limiter backed by Supabase
 * `increment_api_rate_limit` RPC. Enforces a unified quota across `/v1/api/*`
 * and `/v1/mcp` using `token:<token.id>`.
 */
export function keyRateLimitMiddleware(
  opts?: KeyRateLimitOptions
): MiddlewareHandler<AppEnv> {
  const limit = opts?.limit ?? 120;
  const windowSeconds = opts?.windowSeconds ?? 60;

  return async (c, next) => {
    const token = c.get('agentToken');
    const supabaseAdmin = c.get('supabaseAdmin');

    if (!token || !supabaseAdmin || typeof supabaseAdmin.rpc !== 'function') {
      await next();
      return;
    }

    const { data, error } = await supabaseAdmin.rpc('increment_api_rate_limit', {
      p_rate_key: `token:${token.id}`,
      p_limit: limit,
      p_window_seconds: windowSeconds,
    });

    if (error) {
      await next();
      return;
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row) {
      await next();
      return;
    }

    const resetMs = new Date(row.reset_at).getTime();
    const resetUnixSeconds = Number.isFinite(resetMs)
      ? Math.ceil(resetMs / 1000)
      : Math.ceil(Date.now() / 1000) + windowSeconds;
    const remaining = Math.max(0, Number(row.remaining ?? 0));

    c.header('X-RateLimit-Limit', String(limit));
    c.header('X-RateLimit-Remaining', String(remaining));
    c.header('X-RateLimit-Reset', String(resetUnixSeconds));

    if (!row.allowed) {
      const retryAfter = Number.isFinite(resetMs)
        ? Math.max(1, Math.ceil((resetMs - Date.now()) / 1000))
        : windowSeconds;
      c.header('Retry-After', String(retryAfter));

      if (c.req.path.startsWith('/v1/api')) {
        return problemResponse(c, {
          status: 429,
          code: 'RATE_LIMIT_EXCEEDED',
          title: 'Rate Limit Exceeded',
          detail: 'Too many requests. Please retry after the rate limit window resets.',
        });
      }

      return c.json({ error: 'Too many requests' }, 429);
    }

    await next();
  };
}
