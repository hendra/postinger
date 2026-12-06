import type { Context } from 'hono';
import type { z } from 'zod';
import { problemResponse } from './problem-details';

export const DEFAULT_PAGINATION_LIMIT = 20;
export const MAX_PAGINATION_LIMIT = 50;

export type PaginationParamsResult =
  | { ok: true; limit: number; cursor: string | null }
  | { ok: false; response: Response };

/**
 * Parses and validates `?limit` (1..50, default 20) and `?cursor` query parameters.
 * Returns a 400 RFC 9457 Problem Details response when `limit` is invalid.
 */
export function parsePaginationParams(c: Context): PaginationParamsResult {
  const rawLimit = c.req.query('limit');
  let limit = DEFAULT_PAGINATION_LIMIT;

  if (rawLimit !== undefined) {
    const isIntegerString = /^\d+$/.test(rawLimit);
    const parsed = isIntegerString ? Number(rawLimit) : Number.NaN;
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_PAGINATION_LIMIT) {
      return {
        ok: false,
        response: problemResponse(c, {
          status: 400,
          code: 'VALIDATION_ERROR',
          title: 'Invalid Pagination Parameters',
          detail: `Query parameter "limit" must be an integer between 1 and ${MAX_PAGINATION_LIMIT}.`,
          errors: [
            {
              field: 'limit',
              message: `Must be an integer between 1 and ${MAX_PAGINATION_LIMIT}`,
              code: 'INVALID_LIMIT',
            },
          ],
        }),
      };
    }
    limit = parsed;
  }

  const rawCursor = c.req.query('cursor');
  return {
    ok: true,
    limit,
    cursor: rawCursor ?? null,
  };
}

/**
 * Encodes a keyset cursor payload as an unpadded base64url JSON string.
 */
export function encodeCursor(payload: Record<string, string>): string {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Decodes and Zod-validates an opaque base64url JSON cursor.
 * Returns `null` for malformed, non-JSON, or schema-invalid cursors.
 */
export function decodeCursor<T extends Record<string, string>>(
  raw: string,
  schema: z.ZodType<T>
): T | null {
  if (!raw || !/^[A-Za-z0-9_-]+$/.test(raw) || raw.length % 4 === 1) {
    return null;
  }

  try {
    let base64 = raw.replace(/-/g, '+').replace(/_/g, '/');
    while (base64.length % 4 !== 0) {
      base64 += '=';
    }

    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }

    const jsonText = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);
    const parsed: unknown = JSON.parse(jsonText);
    const validated = schema.safeParse(parsed);
    return validated.success ? validated.data : null;
  } catch {
    return null;
  }
}

/**
 * Returns a standard cursor-paginated JSON envelope `{ data, pagination }`.
 */
export function paginatedJson(
  c: Context,
  data: unknown[],
  limit: number,
  nextCursor: string | null
): Response {
  return c.json({
    data,
    pagination: {
      limit,
      nextCursor,
      hasMore: nextCursor !== null,
    },
  });
}
