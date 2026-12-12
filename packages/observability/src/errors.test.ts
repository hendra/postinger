import { describe, expect, it } from 'bun:test';
import { normalizeMetaError, normalizeGoogleError, normalizeTikTokError, formatProviderDiagnostic } from './errors';

describe('provider error normalization', () => {
  it('normalizes Meta errors', () => {
    const err = normalizeMetaError({
      error: { message: 'Invalid OAuth access token.', type: 'OAuthException', code: 190, error_subcode: 463, fbtrace_id: 'trace123' },
    }, 400);
    expect(err.providerErrorCode).toBe('190');
    expect(err.providerErrorSubcode).toBe('463');
    expect(err.providerTraceId).toBe('trace123');
    expect(err.category).toBe('authentication');
  });

  it('normalizes Google quota errors', () => {
    const err = normalizeGoogleError({ error: { errors: [{ reason: 'quotaExceeded', message: 'Quota exceeded' }], code: 403 } }, 403);
    expect(err.providerErrorCode).toBe('quotaExceeded');
    expect(err.category).toBe('quota_exceeded');
  });

  it('normalizes TikTok errors', () => {
    const err = normalizeTikTokError({ error: { code: 'rate_limit_exceeded', message: 'Too many requests', log_id: 'log1' } }, 429);
    expect(err.providerErrorCode).toBe('rate_limit_exceeded');
    expect(err.providerTraceId).toBe('log1');
    expect(err.category).toBe('rate_limit');
  });

  it('formats diagnostics safely', () => {
    const msg = formatProviderDiagnostic({
      platform: 'facebook',
      operation: 'publish',
      httpStatus: 400,
      code: '190',
      subcode: '463',
      type: 'OAuthException',
      traceId: 'trace123',
      category: 'authentication',
      message: 'Invalid OAuth access token.',
    });
    expect(msg).toContain('http=400');
    expect(msg).toContain('code=190');
    expect(msg).toContain('trace=trace123');
  });
});
