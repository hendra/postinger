import { describe, expect, it } from 'bun:test';
import { redactString, sanitizeContext, sanitizeErrorObject } from './sanitize';

describe('sanitize', () => {
  it('redacts bearer tokens and sensitive query params', () => {
    const out = redactString('Authorization: Bearer abc.def.ghi?access_token=secret&foo=1');
    expect(out).not.toContain('abc.def.ghi');
    expect(out).not.toContain('secret');
    expect(out).toContain('[REDACTED]');
  });

  it('sanitizes error objects and nested causes', () => {
    const err = new Error('failed with token=abc123');
    (err as Error & { cause?: unknown }).cause = { password: 'p@ss', nested: { authorization: 'Bearer xyz' } };
    const sanitized = sanitizeErrorObject(err);
    expect(sanitized.message).not.toContain('abc123');
    expect(JSON.stringify(sanitized.cause)).not.toContain('p@ss');
    expect(JSON.stringify(sanitized.cause)).not.toContain('xyz');
  });

  it('keeps only allowlisted context keys and redacts sensitive extra values', () => {
    const sanitized = sanitizeContext({
      operation: 'publish',
      platform: 'facebook',
      requestId: 'req-1',
      extra: { code: '190', access_token: 'secret' },
      authorization: 'Bearer nope',
      random: 'drop-me',
    } as any);

    expect(sanitized.operation).toBe('publish');
    expect(sanitized.requestId).toBe('req-1');
    expect((sanitized as any).authorization).toBeUndefined();
    expect((sanitized as any).random).toBeUndefined();
    expect(JSON.stringify(sanitized.extra)).toContain('[REDACTED]');
    expect(JSON.stringify(sanitized.extra)).not.toContain('secret');
  });
});
