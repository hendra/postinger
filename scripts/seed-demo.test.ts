import { describe, expect, it } from 'bun:test';
import {
  assertAllowedSeedEnv,
  buildDemoSeedData,
  parseDemoSeedConfig,
  DEMO_ACCOUNT_IDS,
  DEMO_POST_IDS,
  DEMO_TEMPLATE_IDS,
} from './seed-demo-lib';

const baseEnv = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role',
  DEMO_EMAIL: 'demo@example.com',
  DEMO_PASSWORD: 'demo-password',
  DEMO_SEED_ENV: 'development',
};

describe('seed demo config guards', () => {
  it('rejects production environment', () => {
    expect(() => assertAllowedSeedEnv('production')).toThrow(/production/i);
    expect(() => parseDemoSeedConfig({ ...baseEnv, DEMO_SEED_ENV: 'production' })).toThrow(/production/i);
  });

  it('rejects unknown environment', () => {
    expect(() => assertAllowedSeedEnv('prod')).toThrow(/Invalid DEMO_SEED_ENV/);
    expect(() => assertAllowedSeedEnv('test')).toThrow(/Invalid DEMO_SEED_ENV/);
  });

  it('rejects missing required variables', () => {
    expect(() => parseDemoSeedConfig({ ...baseEnv, DEMO_SEED_ENV: undefined } as any)).toThrow(/DEMO_SEED_ENV/);
    expect(() => parseDemoSeedConfig({ ...baseEnv, DEMO_EMAIL: '' } as any)).toThrow(/DEMO_EMAIL/);
    expect(() => parseDemoSeedConfig({ ...baseEnv, DEMO_PASSWORD: '' } as any)).toThrow(/DEMO_PASSWORD/);
    expect(() => parseDemoSeedConfig({ ...baseEnv, SUPABASE_URL: '' } as any)).toThrow(/SUPABASE_URL/);
    expect(() => parseDemoSeedConfig({ ...baseEnv, SUPABASE_SERVICE_ROLE_KEY: '' } as any)).toThrow(/SUPABASE_SERVICE_ROLE_KEY/);
  });
});

describe('buildDemoSeedData', () => {
  it('builds stable demo workspace data for first run', () => {
    const data = buildDemoSeedData('user-1', 'demo@example.com', '2026-12-06T00:00:00.000Z');

    expect(data.profile).toMatchObject({
      id: 'user-1',
      email: 'demo@example.com',
      full_name: 'Demo Creator',
      role: 'user',
      timezone: 'Asia/Jakarta',
    });
    expect(data.accounts).toHaveLength(6);
    expect(data.posts).toHaveLength(8);
    expect(data.targets).toHaveLength(11);
    expect(data.templates).toHaveLength(3);
  });

  it('is idempotent (same stable IDs/counts on repeat run)', () => {
    const a = buildDemoSeedData('user-1', 'demo@example.com', '2026-12-06T00:00:00.000Z');
    const b = buildDemoSeedData('user-1', 'demo@example.com', '2026-12-06T00:00:00.000Z');

    expect(a.accounts.map((r) => r.id)).toEqual(b.accounts.map((r) => r.id));
    expect(a.posts.map((r) => r.id)).toEqual(b.posts.map((r) => r.id));
    expect(a.targets.map((r) => r.id)).toEqual(b.targets.map((r) => r.id));
    expect(a.templates.map((r) => r.id)).toEqual(b.templates.map((r) => r.id));
    expect(a.accounts).toHaveLength(6);
    expect(a.posts).toHaveLength(8);
    expect(a.targets).toHaveLength(11);
    expect(a.templates).toHaveLength(3);
  });

  it('uses stable IDs and no pending/processing publish targets', () => {
    const data = buildDemoSeedData('user-1', 'demo@example.com', '2026-12-06T00:00:00.000Z');

    expect(data.accounts.map((r) => r.id).sort()).toEqual(Object.values(DEMO_ACCOUNT_IDS).sort());
    expect(data.posts.map((r) => r.id).sort()).toEqual(Object.values(DEMO_POST_IDS).sort());
    expect(data.templates.map((r) => r.id).sort()).toEqual(Object.values(DEMO_TEMPLATE_IDS).sort());

    for (const account of data.accounts) {
      expect(account.status).toBe('expired');
      expect(account.encrypted_access_token).toBeNull();
      expect(account.encrypted_refresh_token).toBeNull();
    }

    for (const post of data.posts) {
      expect(['published', 'failed', 'partial_failed', 'cancelled']).toContain(post.status);
      expect(['scheduled', 'processing']).not.toContain(post.status);
    }

    for (const target of data.targets) {
      expect(['published', 'failed', 'cancelled']).toContain(target.status);
      expect(['pending', 'processing']).not.toContain(target.status);
    }

    const futureCancelled = data.posts.filter((p) => p.status === 'cancelled' && new Date(p.scheduled_at).getTime() > Date.now());
    expect(futureCancelled.length).toBeGreaterThanOrEqual(2);
  });
});
