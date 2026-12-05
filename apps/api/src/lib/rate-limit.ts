/**
 * Best-effort in-memory rate limiter (per isolate).
 * This is a baseline guard; Cloudflare rate limiting / WAF rules should be
 * configured for production-grade enforcement across isolates.
 */
type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();

export interface RateLimitResult {
  ok: boolean;
  remaining: number;
  resetAt: number;
}

export function checkRateLimit(key: string, limit: number, windowMs: number, now = Date.now()): RateLimitResult {
  const existing = buckets.get(key);
  if (!existing || existing.resetAt <= now) {
    const resetAt = now + windowMs;
    buckets.set(key, { count: 1, resetAt });
    return { ok: true, remaining: Math.max(0, limit - 1), resetAt };
  }
  existing.count += 1;
  if (existing.count > limit) {
    return { ok: false, remaining: 0, resetAt: existing.resetAt };
  }
  return { ok: true, remaining: Math.max(0, limit - existing.count), resetAt: existing.resetAt };
}

export function rateLimitKey(parts: Array<string | null | undefined>): string {
  return parts.map((p) => (p ?? '').trim() || '-').join(':');
}

// Opportunistic cleanup to avoid unbounded growth in long-lived isolates.
export function pruneRateLimitBuckets(now = Date.now(), max = 5000) {
  if (buckets.size <= max) return;
  for (const [k, v] of buckets) {
    if (v.resetAt <= now) buckets.delete(k);
  }
}
