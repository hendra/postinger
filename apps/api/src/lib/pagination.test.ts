import { describe, expect, it } from 'bun:test';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  decodeCursor,
  encodeCursor,
  paginatedJson,
  parsePaginationParams,
} from './pagination';

describe('parsePaginationParams', () => {
  function createApp() {
    const app = new Hono();
    app.get('/items', (c) => {
      const parsed = parsePaginationParams(c);
      if (!parsed.ok) {
        return parsed.response;
      }
      return c.json({ limit: parsed.limit, cursor: parsed.cursor });
    });
    return app;
  }

  it('defaults limit to 20 and cursor to null when omitted', async () => {
    const app = createApp();
    const res = await app.request('/items');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ limit: 20, cursor: null });
  });

  it('accepts boundary limit values 1 and 50 and passes cursor through', async () => {
    const app = createApp();

    const res1 = await app.request('/items?limit=1&cursor=abc123');
    expect(res1.status).toBe(200);
    expect(await res1.json()).toEqual({ limit: 1, cursor: 'abc123' });

    const res50 = await app.request('/items?limit=50');
    expect(res50.status).toBe(200);
    expect(await res50.json()).toEqual({ limit: 50, cursor: null });
  });

  it('rejects limit < 1, > 50, empty, or non-integer with 400 application/problem+json', async () => {
    const app = createApp();
    const invalidValues = ['0', '-5', '51', '1.5', 'abc', '', '10px'];

    for (const val of invalidValues) {
      const res = await app.request(`/items?limit=${encodeURIComponent(val)}`);
      expect(res.status).toBe(400);
      expect(res.headers.get('content-type')).toBe('application/problem+json');
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.type).toBe('https://api.postinger.id/problems/validation-error');
      expect(body.status).toBe(400);
      expect(body.code).toBe('VALIDATION_ERROR');
      expect(body.instance).toBe('/items');
      expect(body.errors).toEqual([
        {
          field: 'limit',
          message: 'Must be an integer between 1 and 50',
          code: 'INVALID_LIMIT',
        },
      ]);
    }
  });
});

describe('encodeCursor / decodeCursor', () => {
  const CursorSchema = z.object({
    createdAt: z.string().min(1),
    id: z.string().uuid(),
  });

  it('round-trips base64url JSON payloads cleanly', () => {
    const payload = {
      createdAt: '2026-12-07T10:00:00.000Z',
      id: '550e8400-e29b-41d4-a716-446655440000',
    };

    const encoded = encodeCursor(payload);
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(encoded).not.toContain('=');
    expect(encoded).not.toContain('+');
    expect(encoded).not.toContain('/');

    const decoded = decodeCursor(encoded, CursorSchema);
    expect(decoded).toEqual(payload);
  });

  it('returns null for malformed, invalid base64url, non-JSON, or schema-invalid cursors', () => {
    const nonJson = btoa('not-json').replace(/=+$/, '');
    const wrongShape = encodeCursor({ foo: 'bar' });
    const badUuid = encodeCursor({ createdAt: '2026-12-07T00:00:00Z', id: 'not-a-uuid' });

    expect(decodeCursor('', CursorSchema)).toBeNull();
    expect(decodeCursor('!!!not-base64!!!', CursorSchema)).toBeNull();
    expect(decodeCursor('a', CursorSchema)).toBeNull();
    expect(decodeCursor(nonJson, CursorSchema)).toBeNull();
    expect(decodeCursor(wrongShape, CursorSchema)).toBeNull();
    expect(decodeCursor(badUuid, CursorSchema)).toBeNull();
  });
});

describe('paginatedJson', () => {
  it('returns data with pagination metadata when nextCursor is present', async () => {
    const app = new Hono();
    app.get('/items', (c) => paginatedJson(c, [{ id: '1' }, { id: '2' }], 2, 'cursor-2'));

    const res = await app.request('/items');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      data: [{ id: '1' }, { id: '2' }],
      pagination: {
        limit: 2,
        nextCursor: 'cursor-2',
        hasMore: true,
      },
    });
  });

  it('sets hasMore to false when nextCursor is null', async () => {
    const app = new Hono();
    app.get('/items', (c) => paginatedJson(c, [{ id: '1' }], 20, null));

    const res = await app.request('/items');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      data: [{ id: '1' }],
      pagination: {
        limit: 20,
        nextCursor: null,
        hasMore: false,
      },
    });
  });
});
