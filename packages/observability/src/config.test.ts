import { describe, expect, it } from 'bun:test';
import { readServerObservabilityConfig, readBrowserObservabilityConfig } from './config';

describe('observability config', () => {
  it('disables server telemetry by default', () => {
    const cfg = readServerObservabilityConfig({}, { service: 'api', environment: 'development' });
    expect(cfg.enabled).toBe(false);
  });

  it('enables server telemetry only with valid trusted config', () => {
    const cfg = readServerObservabilityConfig({
      POSTHOG_ENABLED: 'true',
      POSTHOG_PROJECT_TOKEN: 'phc_test',
      POSTHOG_HOST: 'https://us.i.posthog.com',
      POSTHOG_ENVIRONMENT: 'staging',
      POSTHOG_RELEASE: 'abc123',
    }, { service: 'api' });
    expect(cfg.enabled).toBe(true);
    expect(cfg.environment).toBe('staging');
    expect(cfg.release).toBe('abc123');
  });

  it('rejects untrusted hosts', () => {
    const cfg = readServerObservabilityConfig({
      POSTHOG_ENABLED: 'true',
      POSTHOG_PROJECT_TOKEN: 'phc_test',
      POSTHOG_HOST: 'https://evil.example.com',
    }, { service: 'api', environment: 'production' });
    expect(cfg.enabled).toBe(false);
  });

  it('parses browser config', () => {
    const cfg = readBrowserObservabilityConfig({
      VITE_POSTHOG_ENABLED: '1',
      VITE_POSTHOG_PROJECT_TOKEN: 'phc_test',
      VITE_POSTHOG_HOST: 'https://eu.i.posthog.com',
      VITE_POSTHOG_ENVIRONMENT: 'production',
    }, { service: 'app' });
    expect(cfg.enabled).toBe(true);
    expect(cfg.environment).toBe('production');
  });
});
