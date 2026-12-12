import { describe, expect, it } from 'bun:test';
import { createApp } from './index';

describe('API error handling', () => {
  it('returns safe 500 response for unexpected thrown errors', async () => {
    const app = createApp();
    app.get('/__test/boom', () => {
      throw new Error('boom token=secret123');
    });

    const res = await app.request('http://localhost/__test/boom', {
      headers: { 'x-request-id': 'req-1', 'x-correlation-id': 'corr-1' },
    }, {
      POSTHOG_ENVIRONMENT: 'test',
      POSTHOG_RELEASE: 'sha-test',
      API_PUBLIC_URL: 'http://localhost:8789',
    } as any);

    expect(res.status).toBe(500);
    const body = await res.json() as any;
    expect(body.error).toBeTruthy();
    expect(JSON.stringify(body)).not.toContain('secret123');
    expect(JSON.stringify(body)).not.toContain('boom token');
  });
});
