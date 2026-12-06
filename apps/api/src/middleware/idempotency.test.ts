import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { Hono } from 'hono';
import type { AppEnv } from '../types';
import { TEST_ENV, createBuilder } from '../test/helpers';
import { idempotencyMiddleware } from './idempotency';

const TOKEN_ID = 'tok-idem-1';
const WS_ID = 'ws-idem-1';

const mockRpc = mock();
const mockFrom = mock();

function buildTestApp(handler?: (c: any) => Promise<Response> | Response) {
  const app = new Hono<AppEnv>();

  app.use('/v1/api/*', async (c, next) => {
    c.set('agentToken', {
      id: TOKEN_ID,
      workspaceId: WS_ID,
      scopes: ['read', 'draft', 'schedule', 'publish'],
    });
    c.set('supabaseAdmin', { rpc: mockRpc, from: mockFrom } as any);
    await next();
  });

  app.use('/v1/api/*', idempotencyMiddleware);

  app.get('/v1/api/posts', (c) => c.json({ ok: true }));
  app.post('/v1/api/posts', async (c) => {
    if (handler) return handler(c);
    const body = await c.req.json();
    return c.json({ ok: true, received: body }, 201);
  });

  return app;
}

describe('idempotencyMiddleware', () => {
  beforeEach(() => {
    mockRpc.mockReset();
    mockFrom.mockReset();
  });

  it('passes straight through for non-POST requests', async () => {
    const app = buildTestApp();
    const res = await app.request(
      'http://localhost/v1/api/posts',
      {
        method: 'GET',
        headers: { 'Idempotency-Key': 'key-1' },
      },
      TEST_ENV
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('passes straight through when Idempotency-Key header is missing', async () => {
    const app = buildTestApp();
    const res = await app.request(
      'http://localhost/v1/api/posts',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'hello' }),
      },
      TEST_ENV
    );

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true, received: { text: 'hello' } });
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('returns 400 VALIDATION_ERROR when Idempotency-Key is empty or whitespace', async () => {
    const app = buildTestApp();

    for (const badKey of ['', '   ']) {
      const res = await app.request(
        'http://localhost/v1/api/posts',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': badKey,
          },
          body: JSON.stringify({ text: 'hello' }),
        },
        TEST_ENV
      );

      expect(res.status).toBe(400);
      expect(res.headers.get('Content-Type')).toContain('application/problem+json');
      const body = (await res.json()) as { code: string };
      expect(body.code).toBe('VALIDATION_ERROR');
      expect(mockRpc).not.toHaveBeenCalled();
    }
  });

  it('returns 400 VALIDATION_ERROR when Idempotency-Key exceeds 255 characters', async () => {
    const app = buildTestApp();
    const res = await app.request(
      'http://localhost/v1/api/posts',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'a'.repeat(256),
        },
        body: JSON.stringify({ text: 'hello' }),
      },
      TEST_ENV
    );

    expect(res.status).toBe(400);
    expect(res.headers.get('Content-Type')).toContain('application/problem+json');
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe('VALIDATION_ERROR');
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('produces identical request_hash for canonically equivalent JSON including nested objects', async () => {
    const hashes: string[] = [];
    mockRpc.mockImplementation(async (_fn: string, params: Record<string, unknown>) => {
      hashes.push(params.p_request_hash as string);
      return {
        data: [{ state: 'completed', response_status: 201, response_body: { ok: true } }],
        error: null,
      };
    });

    const app = buildTestApp();

    await app.request(
      'http://localhost/v1/api/posts',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'canon-key-1',
        },
        body: '{ "b": 2, "a": 1, "nested": { "z": [3, 2, 1], "y": true } }',
      },
      TEST_ENV
    );

    await app.request(
      'http://localhost/v1/api/posts',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'canon-key-1',
        },
        body: '{"nested":{"y":true,"z":[3,2,1]},"a":1,"b":2}',
      },
      TEST_ENV
    );

    expect(hashes).toHaveLength(2);
    expect(hashes[0]).toBe(hashes[1]);
    expect(hashes[0]).toMatch(/^[a-f0-9]{64}$/);
  });

  it('acquires lock on first POST, runs handler, updates row to completed, and returns without Idempotent-Replayed', async () => {
    const updateBuilder = createBuilder({ data: null, error: null });
    mockFrom.mockReturnValue(updateBuilder);
    mockRpc.mockResolvedValue({
      data: [{ state: 'acquired', response_status: null, response_body: null }],
      error: null,
    });

    const handler = mock(async (c: any) => {
      const parsed = await c.req.json();
      expect(parsed).toEqual({ title: 'post' });
      return c.json({ ok: true }, 201);
    });

    const app = buildTestApp(handler);
    const res = await app.request(
      'http://localhost/v1/api/posts',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'first-key',
        },
        body: JSON.stringify({ title: 'post' }),
      },
      TEST_ENV
    );

    expect(res.status).toBe(201);
    expect(res.headers.get('Idempotent-Replayed')).toBeNull();
    expect(await res.json()).toEqual({ ok: true });
    expect(handler).toHaveBeenCalledTimes(1);

    expect(mockRpc).toHaveBeenCalledWith('acquire_idempotency_key', {
      p_token_id: TOKEN_ID,
      p_key: 'first-key',
      p_request_hash: expect.any(String),
      p_ttl_seconds: 86400,
    });

    expect(mockFrom).toHaveBeenCalledWith('api_idempotency_keys');
    expect(updateBuilder.update).toHaveBeenCalledWith({
      status: 'completed',
      response_status: 201,
      response_body: { ok: true },
    });
    expect(updateBuilder.eq).toHaveBeenCalledWith('token_id', TOKEN_ID);
    expect(updateBuilder.eq).toHaveBeenCalledWith('idempotency_key', 'first-key');
  });

  it('replays completed response with Idempotent-Replayed: true without invoking handler', async () => {
    mockRpc.mockResolvedValue({
      data: [
        {
          state: 'completed',
          response_status: 201,
          response_body: { ok: true, id: 'post-123' },
        },
      ],
      error: null,
    });

    const handler = mock(() => new Response('should not run', { status: 500 }));
    const app = buildTestApp(handler);

    const res = await app.request(
      'http://localhost/v1/api/posts',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'replay-key',
        },
        body: JSON.stringify({ title: 'post' }),
      },
      TEST_ENV
    );

    expect(res.status).toBe(201);
    expect(res.headers.get('Idempotent-Replayed')).toBe('true');
    expect(await res.json()).toEqual({ ok: true, id: 'post-123' });
    expect(handler).not.toHaveBeenCalled();
  });

  it('returns 422 IDEMPOTENCY_MISMATCH when state is mismatch', async () => {
    mockRpc.mockResolvedValue({
      data: [{ state: 'mismatch', response_status: null, response_body: null }],
      error: null,
    });

    const handler = mock(() => new Response('should not run', { status: 200 }));
    const app = buildTestApp(handler);

    const res = await app.request(
      'http://localhost/v1/api/posts',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'mismatch-key',
        },
        body: JSON.stringify({ title: 'different' }),
      },
      TEST_ENV
    );

    expect(res.status).toBe(422);
    expect(res.headers.get('Content-Type')).toContain('application/problem+json');
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe('IDEMPOTENCY_MISMATCH');
    expect(handler).not.toHaveBeenCalled();
  });

  it('returns 409 IDEMPOTENCY_CONFLICT when state is in_progress', async () => {
    mockRpc.mockResolvedValue({
      data: [{ state: 'in_progress', response_status: null, response_body: null }],
      error: null,
    });

    const handler = mock(() => new Response('should not run', { status: 200 }));
    const app = buildTestApp(handler);

    const res = await app.request(
      'http://localhost/v1/api/posts',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'inflight-key',
        },
        body: JSON.stringify({ title: 'post' }),
      },
      TEST_ENV
    );

    expect(res.status).toBe(409);
    expect(res.headers.get('Content-Type')).toContain('application/problem+json');
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe('IDEMPOTENCY_CONFLICT');
    expect(handler).not.toHaveBeenCalled();
  });

  it('deletes in_progress row when handler returns 400 so a retry can succeed', async () => {
    const deleteBuilder = createBuilder({ data: null, error: null });
    const updateBuilder = createBuilder({ data: null, error: null });

    let callCount = 0;
    mockFrom.mockImplementation(() => {
      callCount += 1;
      return callCount === 1 ? deleteBuilder : updateBuilder;
    });
    mockRpc.mockResolvedValue({
      data: [{ state: 'acquired', response_status: null, response_body: null }],
      error: null,
    });

    let attempt = 0;
    const app = buildTestApp(async (c: any) => {
      attempt += 1;
      if (attempt === 1) {
        return c.json({ error: 'bad input' }, 400);
      }
      return c.json({ ok: true }, 201);
    });

    const firstRes = await app.request(
      'http://localhost/v1/api/posts',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'retry-400-key',
        },
        body: JSON.stringify({ title: 'post' }),
      },
      TEST_ENV
    );

    expect(firstRes.status).toBe(400);
    expect(deleteBuilder.delete).toHaveBeenCalledTimes(1);
    expect(deleteBuilder.eq).toHaveBeenCalledWith('token_id', TOKEN_ID);
    expect(deleteBuilder.eq).toHaveBeenCalledWith('idempotency_key', 'retry-400-key');

    const secondRes = await app.request(
      'http://localhost/v1/api/posts',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'retry-400-key',
        },
        body: JSON.stringify({ title: 'post' }),
      },
      TEST_ENV
    );

    expect(secondRes.status).toBe(201);
    expect(updateBuilder.update).toHaveBeenCalledWith({
      status: 'completed',
      response_status: 201,
      response_body: { ok: true },
    });
  });

  it('deletes in_progress row when handler throws an error', async () => {
    const deleteBuilder = createBuilder({ data: null, error: null });
    mockFrom.mockReturnValue(deleteBuilder);
    mockRpc.mockResolvedValue({
      data: [{ state: 'acquired', response_status: null, response_body: null }],
      error: null,
    });

    const app = new Hono<AppEnv>();
    app.onError((err, c) => c.json({ error: err.message }, 500));
    app.use('/v1/api/*', async (c, next) => {
      c.set('agentToken', {
        id: TOKEN_ID,
        workspaceId: WS_ID,
        scopes: ['publish'],
      });
      c.set('supabaseAdmin', { rpc: mockRpc, from: mockFrom } as any);
      await next();
    });
    app.use('/v1/api/*', idempotencyMiddleware);
    app.post('/v1/api/posts', () => {
      throw new Error('boom');
    });

    const res = await app.request(
      'http://localhost/v1/api/posts',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'throw-key',
        },
        body: JSON.stringify({ title: 'post' }),
      },
      TEST_ENV
    );

    expect(res.status).toBe(500);
    expect(deleteBuilder.delete).toHaveBeenCalledTimes(1);
    expect(deleteBuilder.eq).toHaveBeenCalledWith('token_id', TOKEN_ID);
    expect(deleteBuilder.eq).toHaveBeenCalledWith('idempotency_key', 'throw-key');
  });
});
