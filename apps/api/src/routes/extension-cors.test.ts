import { describe, expect, it } from 'bun:test';
import { app } from '../index';

describe('extension CORS origins', () => {
  it('allows chrome-extension:// and moz-extension:// origins on /v1/health', async () => {
    for (const origin of [
      'chrome-extension://abcdefghijklmnopabcdefghijklmnop',
      'moz-extension://12345678-1234-1234-1234-1234567890ab',
    ]) {
      const res = await app.request('/v1/health', {
        method: 'OPTIONS',
        headers: {
          Origin: origin,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'Authorization, Content-Type, X-Workspace-Id',
        },
      });
      expect(res.status).toBe(204);
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe(origin);
      expect(res.headers.get('Access-Control-Allow-Headers')).toContain('X-Workspace-Id');
    }
  });

  it('rejects untrusted https origins', async () => {
    const res = await app.request('/v1/health', {
      method: 'GET',
      headers: { Origin: 'https://evil.example.com' },
    });
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });
});
