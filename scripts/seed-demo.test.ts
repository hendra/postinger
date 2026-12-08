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
    const data = buildDemoSeedData('user-1', 'demo@example.com', 'ws-1', '2026-12-06T00:00:00.000Z');

    expect(data.workspace).toMatchObject({
      id: 'ws-1',
      owner_user_id: 'user-1',
      is_personal: true,
      plan: 'pro',
      plan_status: 'active',
    });
    expect(data.profile).toMatchObject({
      id: 'user-1',
      email: 'demo@example.com',
      full_name: 'Demo Creator',
      role: 'user',
      timezone: 'Asia/Jakarta',
      active_workspace_id: 'ws-1',
    });
    expect(data.accounts).toHaveLength(6);
    expect(data.posts).toHaveLength(10);
    expect(data.targets).toHaveLength(11);
    expect(data.analytics).toHaveLength(5);
    expect(data.templates).toHaveLength(3);
  });

  it('is idempotent (same stable IDs/counts on repeat run)', () => {
    const a = buildDemoSeedData('user-1', 'demo@example.com', 'ws-1', '2026-12-06T00:00:00.000Z');
    const b = buildDemoSeedData('user-1', 'demo@example.com', 'ws-1', '2026-12-06T00:00:00.000Z');

    expect(a.accounts.map((r) => r.id)).toEqual(b.accounts.map((r) => r.id));
    expect(a.posts.map((r) => r.id)).toEqual(b.posts.map((r) => r.id));
    expect(a.targets.map((r) => r.id)).toEqual(b.targets.map((r) => r.id));
    expect(a.analytics.map((r) => r.post_target_id)).toEqual(b.analytics.map((r) => r.post_target_id));
    expect(a.templates.map((r) => r.id)).toEqual(b.templates.map((r) => r.id));
  });

  it('scopes all records to workspace_id and keeps no scheduled/processing posts or pending targets', () => {
    const data = buildDemoSeedData('user-1', 'demo@example.com', 'ws-1', '2026-12-06T00:00:00.000Z');

    expect(data.accounts.map((r) => r.id).sort()).toEqual(Object.values(DEMO_ACCOUNT_IDS).sort());
    expect(data.posts.map((r) => r.id).sort()).toEqual(Object.values(DEMO_POST_IDS).sort());
    expect(data.templates.map((r) => r.id).sort()).toEqual(Object.values(DEMO_TEMPLATE_IDS).sort());

    for (const account of data.accounts) {
      expect(account.workspace_id).toBe('ws-1');
      expect(account.status).toBe('expired');
      expect(account.encrypted_access_token).toBeNull();
      expect(account.encrypted_refresh_token).toBeNull();
    }

    for (const post of data.posts) {
      expect(post.workspace_id).toBe('ws-1');
      expect(['published', 'failed', 'partial_failed', 'cancelled', 'draft']).toContain(post.status);
      expect(['scheduled', 'processing']).not.toContain(post.status);
    }

    for (const target of data.targets) {
      expect(target.workspace_id).toBe('ws-1');
      expect(['published', 'failed', 'cancelled']).toContain(target.status);
      expect(['pending', 'processing']).not.toContain(target.status);
    }

    for (const metric of data.analytics) {
      expect(metric.workspace_id).toBe('ws-1');
      expect(metric.sync_status).toBe('ok');
    }

    for (const template of data.templates) {
      expect(template.workspace_id).toBe('ws-1');
    }

    const futureCancelled = data.posts.filter((p) => p.status === 'cancelled' && p.scheduled_at && new Date(p.scheduled_at).getTime() > Date.now());
    expect(futureCancelled.length).toBeGreaterThanOrEqual(2);
  });
});
