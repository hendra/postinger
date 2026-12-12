import { describe, expect, it } from 'bun:test';
import { createServerObservability } from './server';

describe('server observability', () => {
  it('returns a safe no-op when disabled', async () => {
    const obs = createServerObservability({}, { service: 'jadwaloka-api', environment: 'test' });
    expect(() => obs.captureException(new Error('boom'), { operation: 'test' })).not.toThrow();
    expect(() => obs.error('x', { operation: 'test' })).not.toThrow();
    await expect(obs.flush()).resolves.toBeUndefined();
  });

  it('does not throw on invalid config', () => {
    const obs = createServerObservability({ POSTHOG_ENABLED: 'true', POSTHOG_HOST: 'https://bad.example' }, { service: 'jadwaloka-api', environment: 'test' });
    expect(() => obs.captureException(new Error('boom'))).not.toThrow();
  });
});
