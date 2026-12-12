import { describe, expect, it } from 'bun:test';
import { Hono } from 'hono';
import { problemResponse, type ProblemCode } from './problem-details';

describe('problemResponse', () => {
  it('sets Content-Type application/problem+json, status, type slug, title, detail, instance, and code', async () => {
    const app = new Hono();
    app.get('/v1/api/posts', (c) =>
      problemResponse(c, {
        status: 429,
        code: 'RATE_LIMIT_EXCEEDED',
        title: 'Too Many Requests',
        detail: 'Rate limit of 120 requests per minute exceeded.',
      })
    );

    const res = await app.request('/v1/api/posts');
    expect(res.status).toBe(429);
    expect(res.headers.get('content-type')).toBe('application/problem+json');

    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({
      type: 'https://api.jadwaloka.id/problems/rate-limit-exceeded',
      title: 'Too Many Requests',
      status: 429,
      detail: 'Rate limit of 120 requests per minute exceeded.',
      instance: '/v1/api/posts',
      code: 'RATE_LIMIT_EXCEEDED',
    });
    expect('errors' in body).toBe(false);
  });

  it('includes optional errors array when provided', async () => {
    const app = new Hono();
    app.post('/v1/api/posts', (c) =>
      problemResponse(c, {
        status: 400,
        code: 'VALIDATION_ERROR',
        title: 'Validation Failed',
        detail: 'One or more request fields are invalid.',
        errors: [
          { field: 'caption', message: 'Required', code: 'invalid_type' },
          { message: 'At least one target is required' },
        ],
      })
    );

    const res = await app.request('/v1/api/posts', { method: 'POST' });
    expect(res.status).toBe(400);
    expect(res.headers.get('content-type')).toBe('application/problem+json');

    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({
      type: 'https://api.jadwaloka.id/problems/validation-error',
      title: 'Validation Failed',
      status: 400,
      detail: 'One or more request fields are invalid.',
      instance: '/v1/api/posts',
      code: 'VALIDATION_ERROR',
      errors: [
        { field: 'caption', message: 'Required', code: 'invalid_type' },
        { message: 'At least one target is required' },
      ],
    });
  });

  it('maps every ProblemCode to a stable kebab-case problem URI and preserves headers set on context', async () => {
    const cases: Array<[ProblemCode, number, string]> = [
      ['VALIDATION_ERROR', 400, 'validation-error'],
      ['UNAUTHORIZED', 401, 'unauthorized'],
      ['FORBIDDEN', 403, 'forbidden'],
      ['NOT_FOUND', 404, 'not-found'],
      ['RATE_LIMIT_EXCEEDED', 429, 'rate-limit-exceeded'],
      ['IDEMPOTENCY_CONFLICT', 409, 'idempotency-conflict'],
      ['IDEMPOTENCY_MISMATCH', 422, 'idempotency-mismatch'],
      ['QUOTA_EXCEEDED', 422, 'quota-exceeded'],
      ['INVALID_STATE', 409, 'invalid-state'],
      ['INTERNAL_ERROR', 500, 'internal-error'],
    ];

    const app = new Hono();
    app.get('/v1/api/test/:code', (c) => {
      const code = c.req.param('code') as ProblemCode;
      const status = Number(c.req.query('status') ?? 400);
      c.header('X-Custom-Header', 'kept');
      return problemResponse(c, {
        status,
        code,
        title: 'Problem',
        detail: 'Detail',
      });
    });

    for (const [code, status, slug] of cases) {
      const res = await app.request(`/v1/api/test/${code}?status=${status}`);
      expect(res.status).toBe(status);
      expect(res.headers.get('content-type')).toBe('application/problem+json');
      expect(res.headers.get('x-custom-header')).toBe('kept');
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.type).toBe(`https://api.jadwaloka.id/problems/${slug}`);
      expect(body.code).toBe(code);
      expect(body.instance).toBe(`/v1/api/test/${code}`);
    }
  });
});
