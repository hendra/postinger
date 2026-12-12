import type { MiddlewareHandler } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { TypedSupabaseClient } from '@jadwaloka/db';
import type { AppEnv } from '../types';
import { problemResponse } from '../lib/problem-details';

const IDEMPOTENCY_TTL_SECONDS = 86_400;

function canonicalizeValue(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalizeValue(item))).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalizeValue(obj[k])}`).join(',')}}`;
}

function canonicalizeBody(rawBody: string): string {
  if (rawBody.trim().length === 0) return '';
  try {
    return canonicalizeValue(JSON.parse(rawBody));
  } catch {
    return rawBody;
  }
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function releaseInProgressKey(
  supabaseAdmin: TypedSupabaseClient,
  tokenId: string,
  key: string
): Promise<void> {
  try {
    await supabaseAdmin
      .from('api_idempotency_keys')
      .delete()
      .eq('token_id', tokenId)
      .eq('idempotency_key', key)
      .eq('status', 'in_progress');
  } catch {
    // Best-effort cleanup; expired rows are purged by acquire_idempotency_key.
  }
}

/**
 * Enforces 24-hour idempotency for `POST /v1/api/*` requests that supply an
 * `Idempotency-Key` header, backed by `acquire_idempotency_key` and `api_idempotency_keys`.
 */
export const idempotencyMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.req.method !== 'POST') {
    await next();
    return;
  }

  const rawKey = c.req.header('Idempotency-Key');
  if (rawKey === undefined) {
    await next();
    return;
  }

  const key = rawKey.trim();
  if (key.length === 0 || key.length > 255) {
    return problemResponse(c, {
      status: 400,
      code: 'VALIDATION_ERROR',
      title: 'Validation Error',
      detail: 'Idempotency-Key header must be between 1 and 255 non-whitespace characters.',
      errors: [{ field: 'Idempotency-Key', message: 'Must be between 1 and 255 characters' }],
    });
  }

  const token = c.get('agentToken');
  const supabaseAdmin = c.get('supabaseAdmin');
  if (!token || !supabaseAdmin || typeof supabaseAdmin.rpc !== 'function') {
    await next();
    return;
  }

  const rawBody = await c.req.raw.clone().text();
  const requestHash = await sha256Hex(`${c.req.method} ${c.req.path}\n${canonicalizeBody(rawBody)}`);

  const { data, error } = await supabaseAdmin.rpc('acquire_idempotency_key', {
    p_token_id: token.id,
    p_key: key,
    p_request_hash: requestHash,
    p_ttl_seconds: IDEMPOTENCY_TTL_SECONDS,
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

  if (row.state === 'completed') {
    const status = (row.response_status ?? 200) as ContentfulStatusCode;
    if (row.response_body !== null && row.response_body !== undefined) {
      return c.json(row.response_body, status, { 'Idempotent-Replayed': 'true' });
    }
    return c.newResponse(null, status, { 'Idempotent-Replayed': 'true' });
  }

  if (row.state === 'mismatch') {
    return problemResponse(c, {
      status: 422,
      code: 'IDEMPOTENCY_MISMATCH',
      title: 'Idempotency Key Mismatch',
      detail: 'Idempotency-Key was already used with a different request payload.',
    });
  }

  if (row.state === 'in_progress') {
    return problemResponse(c, {
      status: 409,
      code: 'IDEMPOTENCY_CONFLICT',
      title: 'Idempotency Conflict',
      detail: 'A request with this Idempotency-Key is currently in progress.',
    });
  }

  try {
    await next();
  } catch (err) {
    await releaseInProgressKey(supabaseAdmin, token.id, key);
    throw err;
  }

  if (c.res.status >= 400) {
    await releaseInProgressKey(supabaseAdmin, token.id, key);
    return;
  }

  let responseBody: Record<string, unknown> | null = null;
  const resText = await c.res.clone().text();
  if (resText.length > 0) {
    try {
      responseBody = JSON.parse(resText) as Record<string, unknown>;
    } catch {
      responseBody = null;
    }
  }

  await supabaseAdmin
    .from('api_idempotency_keys')
    .update({
      status: 'completed',
      response_status: c.res.status,
      response_body: responseBody,
    })
    .eq('token_id', token.id)
    .eq('idempotency_key', key)
    .eq('status', 'in_progress');
};
