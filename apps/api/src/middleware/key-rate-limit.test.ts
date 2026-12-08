import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { Hono } from 'hono';
import * as dbModule from '@postinger/db';
import { MESSAGES_ID, type PlanId } from '@postinger/shared';
import type { AppEnv } from '../types';
import { getUtcMonthWindow } from '../lib/plans';
import { TEST_ENV, USER_ID, createBuilder } from '../test/helpers';
import { agentTokenAuthMiddleware, requireAgentScope } from './agent-token-auth';
import { keyRateLimitMiddleware } from './key-rate-limit';

const RAW_TOKEN = 'pst_abcdefghijklmnopqrstuvwxyzABCDEFGH123456';
const TOKEN_ID = 'tok-rate-1';
const WS_ID = 'ws-rate-1';

const mockFrom = mock();
const mockRpc = mock();

function setupAuthMocks(
  scopes: string[] = ['read'],
  options?: { plan?: PlanId; activeAccountsCount?: number; socialAccountsError?: boolean }
) {
  const plan = options?.plan ?? 'free';
  const activeAccountsCount = options?.activeAccountsCount ?? 0;

  mockFrom.mockImplementation((table: string) => {
    if (table === 'workspace_agent_tokens') {
      const b: any = createBuilder({ data: null, error: null });
      b.maybeSingle = mock().mockResolvedValue({
        data: {
          id: TOKEN_ID,
          workspace_id: WS_ID,
          created_by: USER_ID,
          scopes,
          expires_at: null,
          revoked_at: null,
        },
        error: null,
      });
      b.update = mock(() => b);
      b.eq = mock(() => b);
      b.then = (resolve: any) => Promise.resolve({ data: null, error: null }).then(resolve);
      return b;
    }
    if (table === 'workspace_members') return createBuilder({ data: { role: 'owner' }, error: null });
    if (table === 'profiles') return createBuilder({ data: { email: 'u@test.id', role: 'user' }, error: null });
    if (table === 'workspaces') {
      return createBuilder({
        data: { id: WS_ID, name: 'Personal', plan, plan_status: 'active' },
        error: null,
      });
    }
    if (table === 'social_accounts') {
      if (options?.socialAccountsError) {
        return createBuilder({ data: null, error: { message: 'db failure' } });
      }
      const rows = Array.from({ length: activeAccountsCount }, (_, idx) => ({
        id: `acc-${idx + 1}`,
        user_id: USER_ID,
        platform: 'youtube',
        platform_account_id: `yt-${idx + 1}`,
        status: 'connected',
      }));
      return createBuilder({ data: rows, count: rows.length, error: null });
    }
    return createBuilder({ data: null, error: null });
  });
}

function buildTestApp() {
  const testApp = new Hono<AppEnv>();

  testApp.use('/v1/api/*', agentTokenAuthMiddleware, keyRateLimitMiddleware());
  testApp.get('/v1/api/test', requireAgentScope('read'), (c) => c.json({ ok: true }));
  testApp.get('/v1/api/publish-only', requireAgentScope('publish'), (c) => c.json({ ok: true }));

  testApp.use('/v1/mcp', agentTokenAuthMiddleware, keyRateLimitMiddleware());
  testApp.post('/v1/mcp', requireAgentScope('read'), (c) => c.json({ ok: true }));
  testApp.post('/v1/mcp/publish-only', agentTokenAuthMiddleware, requireAgentScope('publish'), (c) =>
    c.json({ ok: true })
  );

  return testApp;
}

describe('keyRateLimitMiddleware & agentTokenAuthMiddleware error adaptation', () => {
  beforeEach(() => {
    mockFrom.mockReset();
    mockRpc.mockReset();
    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation(
      (() => ({ from: mockFrom, rpc: mockRpc })) as any
    );
    spyOn(dbModule, 'createSupabaseUser').mockImplementation((() => ({ from: mockFrom })) as any);
  });

  afterEach(() => {
    mock.restore();
  });

  it('allows request when rate limit is not exceeded and sets X-RateLimit-* headers', async () => {
    setupAuthMocks(['read']);
    const resetIso = new Date(Date.now() + 45_000).toISOString();
    mockRpc.mockResolvedValue({
      data: [{ allowed: true, current_count: 1, remaining: 119, reset_at: resetIso }],
      error: null,
    });

    const app = buildTestApp();
    const res = await app.request(
      'http://localhost/v1/api/test',
      { headers: { Authorization: `Bearer ${RAW_TOKEN}` } },
      TEST_ENV
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('X-RateLimit-Limit')).toBe('120');
    expect(res.headers.get('X-RateLimit-Remaining')).toBe('119');
    expect(res.headers.get('X-RateLimit-Reset')).toBe(
      String(Math.ceil(new Date(resetIso).getTime() / 1000))
    );
    expect(mockRpc).toHaveBeenCalledWith('increment_api_rate_limit', {
      p_rate_key: `token:${TOKEN_ID}`,
      p_limit: 120,
      p_window_seconds: 60,
    });
  });

  it('returns 429 application/problem+json with Retry-After >= 1 and X-RateLimit-* headers on /v1/api/*', async () => {
    setupAuthMocks(['read']);
    const resetIso = new Date(Date.now() + 30_000).toISOString();
    mockRpc.mockResolvedValue({
      data: [{ allowed: false, current_count: 121, remaining: 0, reset_at: resetIso }],
      error: null,
    });

    const app = buildTestApp();
    const res = await app.request(
      'http://localhost/v1/api/test',
      { headers: { Authorization: `Bearer ${RAW_TOKEN}` } },
      TEST_ENV
    );

    expect(res.status).toBe(429);
    expect(res.headers.get('Content-Type')).toContain('application/problem+json');
    expect(res.headers.get('X-RateLimit-Limit')).toBe('120');
    expect(res.headers.get('X-RateLimit-Remaining')).toBe('0');
    expect(res.headers.get('X-RateLimit-Reset')).toBe(
      String(Math.ceil(new Date(resetIso).getTime() / 1000))
    );
    const retryAfter = Number(res.headers.get('Retry-After'));
    expect(retryAfter).toBeGreaterThanOrEqual(1);

    const body = (await res.json()) as any;
    expect(body.status).toBe(429);
    expect(body.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(body.instance).toBe('/v1/api/test');
  });

  it('returns 429 { error } JSON on /v1/mcp and uses identical p_rate_key', async () => {
    setupAuthMocks(['read']);
    const resetIso = new Date(Date.now() + 20_000).toISOString();
    mockRpc.mockResolvedValue({
      data: [{ allowed: false, current_count: 121, remaining: 0, reset_at: resetIso }],
      error: null,
    });

    const app = buildTestApp();
    const res = await app.request(
      'http://localhost/v1/mcp',
      { method: 'POST', headers: { Authorization: `Bearer ${RAW_TOKEN}` } },
      TEST_ENV
    );

    expect(res.status).toBe(429);
    expect(res.headers.get('Content-Type')).toContain('application/json');
    expect(res.headers.get('Content-Type')).not.toContain('application/problem+json');
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
    expect(res.headers.get('X-RateLimit-Limit')).toBe('120');
    expect(res.headers.get('X-RateLimit-Remaining')).toBe('0');

    const body = (await res.json()) as any;
    expect(typeof body.error).toBe('string');

    expect(mockRpc).toHaveBeenCalledWith('increment_api_rate_limit', {
      p_rate_key: `token:${TOKEN_ID}`,
      p_limit: 120,
      p_window_seconds: 60,
    });
  });

  it('returns 401/403 application/problem+json on /v1/api/* and keeps { error } JSON on /v1/mcp', async () => {
    const app = buildTestApp();

    // 401 on /v1/api/*
    const api401 = await app.request('http://localhost/v1/api/test', {}, TEST_ENV);
    expect(api401.status).toBe(401);
    expect(api401.headers.get('Content-Type')).toContain('application/problem+json');
    const api401Body = (await api401.json()) as any;
    expect(api401Body.code).toBe('UNAUTHORIZED');
    expect(api401Body.status).toBe(401);
    expect(api401Body.instance).toBe('/v1/api/test');

    // 401 on /v1/mcp
    const mcp401 = await app.request('http://localhost/v1/mcp', { method: 'POST' }, TEST_ENV);
    expect(mcp401.status).toBe(401);
    expect(mcp401.headers.get('Content-Type')).toContain('application/json');
    expect(mcp401.headers.get('Content-Type')).not.toContain('application/problem+json');
    const mcp401Body = (await mcp401.json()) as any;
    expect(typeof mcp401Body.error).toBe('string');

    // 403 on /v1/api/*
    setupAuthMocks(['read']);
    mockRpc.mockResolvedValue({
      data: [{ allowed: true, current_count: 1, remaining: 119, reset_at: new Date(Date.now() + 60_000).toISOString() }],
      error: null,
    });
    const api403 = await app.request(
      'http://localhost/v1/api/publish-only',
      { headers: { Authorization: `Bearer ${RAW_TOKEN}` } },
      TEST_ENV
    );
    expect(api403.status).toBe(403);
    expect(api403.headers.get('Content-Type')).toContain('application/problem+json');
    const api403Body = (await api403.json()) as any;
    expect(api403Body.code).toBe('FORBIDDEN');
    expect(api403Body.status).toBe(403);

    // 403 on /v1/mcp/publish-only
    const mcp403 = await app.request(
      'http://localhost/v1/mcp/publish-only',
      { method: 'POST', headers: { Authorization: `Bearer ${RAW_TOKEN}` } },
      TEST_ENV
    );
    expect(mcp403.status).toBe(403);
    expect(mcp403.headers.get('Content-Type')).toContain('application/json');
    expect(mcp403.headers.get('Content-Type')).not.toContain('application/problem+json');
    const mcp403Body = (await mcp403.json()) as any;
    expect(typeof mcp403Body.error).toBe('string');
  });

  it('passes gracefully when supabaseAdmin.rpc is missing', async () => {
    mock.restore();
    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation((() => ({ from: mockFrom })) as any);
    spyOn(dbModule, 'createSupabaseUser').mockImplementation((() => ({ from: mockFrom })) as any);
    setupAuthMocks(['read']);

    const app = buildTestApp();
    const res = await app.request(
      'http://localhost/v1/api/test',
      { headers: { Authorization: `Bearer ${RAW_TOKEN}` } },
      TEST_ENV
    );

    expect(res.status).toBe(200);
  });
});

describe('keyRateLimitMiddleware monthly API request pool', () => {
  beforeEach(() => {
    mockFrom.mockReset();
    mockRpc.mockReset();
    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation(
      (() => ({ from: mockFrom, rpc: mockRpc })) as any
    );
    spyOn(dbModule, 'createSupabaseUser').mockImplementation((() => ({ from: mockFrom })) as any);
  });

  afterEach(() => {
    mock.restore();
  });

  it.each([
    { plan: 'free' as PlanId, activeAccountsCount: 0, expectedLimit: 1000 },
    { plan: 'free' as PlanId, activeAccountsCount: 3, expectedLimit: 3000 },
    { plan: 'standard' as PlanId, activeAccountsCount: 4, expectedLimit: 12000 },
    { plan: 'pro' as PlanId, activeAccountsCount: 10, expectedLimit: 100000 },
  ])(
    'computes $expectedLimit monthly limit for $plan plan with $activeAccountsCount active accounts',
    async ({ plan, activeAccountsCount, expectedLimit }) => {
      setupAuthMocks(['read'], { plan, activeAccountsCount });
      const { monthKey, monthStart, monthEnd } = getUtcMonthWindow();
      const burstResetIso = new Date(Date.now() + 45_000).toISOString();

      mockRpc.mockImplementation(async (fnName: string) => {
        if (fnName === 'increment_api_rate_limit') {
          return {
            data: [{ allowed: true, current_count: 1, remaining: 119, reset_at: burstResetIso }],
            error: null,
          };
        }
        if (fnName === 'increment_monthly_api_quota') {
          return {
            data: [
              {
                allowed: true,
                current_count: 1,
                remaining: expectedLimit - 1,
                reset_at: monthEnd,
              },
            ],
            error: null,
          };
        }
        return { data: null, error: null };
      });

      const app = buildTestApp();
      const res = await app.request(
        'http://localhost/v1/api/test',
        { headers: { Authorization: `Bearer ${RAW_TOKEN}` } },
        TEST_ENV
      );

      expect(res.status).toBe(200);
      expect(mockRpc).toHaveBeenCalledWith('increment_monthly_api_quota', {
        p_rate_key: `ws:${WS_ID}:month:${monthKey}`,
        p_limit: expectedLimit,
        p_month_start: monthStart,
        p_month_end: monthEnd,
      });
      // Burst remaining (119) is tighter than monthly remaining (expectedLimit - 1 >= 999)
      expect(res.headers.get('X-RateLimit-Limit')).toBe('120');
      expect(res.headers.get('X-RateLimit-Remaining')).toBe('119');
    }
  );

  it('uses monthly X-RateLimit-* headers when monthly remaining is tighter than burst remaining', async () => {
    setupAuthMocks(['read'], { plan: 'free', activeAccountsCount: 0 });
    const { monthEnd } = getUtcMonthWindow();
    const burstResetIso = new Date(Date.now() + 45_000).toISOString();

    mockRpc.mockImplementation(async (fnName: string) => {
      if (fnName === 'increment_api_rate_limit') {
        return {
          data: [{ allowed: true, current_count: 1, remaining: 119, reset_at: burstResetIso }],
          error: null,
        };
      }
      if (fnName === 'increment_monthly_api_quota') {
        return {
          data: [{ allowed: true, current_count: 975, remaining: 25, reset_at: monthEnd }],
          error: null,
        };
      }
      return { data: null, error: null };
    });

    const app = buildTestApp();
    const res = await app.request(
      'http://localhost/v1/api/test',
      { headers: { Authorization: `Bearer ${RAW_TOKEN}` } },
      TEST_ENV
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('X-RateLimit-Limit')).toBe('1000');
    expect(res.headers.get('X-RateLimit-Remaining')).toBe('25');
    expect(res.headers.get('X-RateLimit-Reset')).toBe(
      String(Math.ceil(new Date(monthEnd).getTime() / 1000))
    );
  });

  it('returns 429 Problem Details on /v1/api/* when increment_monthly_api_quota returns allowed: false', async () => {
    setupAuthMocks(['read'], { plan: 'free', activeAccountsCount: 0 });
    const { monthEnd } = getUtcMonthWindow();
    const burstResetIso = new Date(Date.now() + 45_000).toISOString();

    mockRpc.mockImplementation(async (fnName: string) => {
      if (fnName === 'increment_api_rate_limit') {
        return {
          data: [{ allowed: true, current_count: 2, remaining: 118, reset_at: burstResetIso }],
          error: null,
        };
      }
      if (fnName === 'increment_monthly_api_quota') {
        return {
          data: [{ allowed: false, current_count: 1000, remaining: 0, reset_at: monthEnd }],
          error: null,
        };
      }
      return { data: null, error: null };
    });

    const app = buildTestApp();
    const res = await app.request(
      'http://localhost/v1/api/test',
      { headers: { Authorization: `Bearer ${RAW_TOKEN}` } },
      TEST_ENV
    );

    expect(res.status).toBe(429);
    expect(res.headers.get('Content-Type')).toContain('application/problem+json');
    expect(res.headers.get('X-RateLimit-Limit')).toBe('1000');
    expect(res.headers.get('X-RateLimit-Remaining')).toBe('0');
    expect(res.headers.get('X-RateLimit-Reset')).toBe(
      String(Math.ceil(new Date(monthEnd).getTime() / 1000))
    );
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);

    const body = (await res.json()) as any;
    expect(body.status).toBe(429);
    expect(body.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(body.detail).toBe(MESSAGES_ID.QUOTA_API_MONTHLY_EXCEEDED);
    expect(body.instance).toBe('/v1/api/test');
  });

  it('returns 429 JSON on /v1/mcp when increment_monthly_api_quota returns allowed: false', async () => {
    setupAuthMocks(['read'], { plan: 'standard', activeAccountsCount: 2 });
    const { monthEnd } = getUtcMonthWindow();
    const burstResetIso = new Date(Date.now() + 45_000).toISOString();

    mockRpc.mockImplementation(async (fnName: string) => {
      if (fnName === 'increment_api_rate_limit') {
        return {
          data: [{ allowed: true, current_count: 1, remaining: 119, reset_at: burstResetIso }],
          error: null,
        };
      }
      if (fnName === 'increment_monthly_api_quota') {
        return {
          data: [{ allowed: false, current_count: 6000, remaining: 0, reset_at: monthEnd }],
          error: null,
        };
      }
      return { data: null, error: null };
    });

    const app = buildTestApp();
    const res = await app.request(
      'http://localhost/v1/mcp',
      { method: 'POST', headers: { Authorization: `Bearer ${RAW_TOKEN}` } },
      TEST_ENV
    );

    expect(res.status).toBe(429);
    expect(res.headers.get('Content-Type')).toContain('application/json');
    expect(res.headers.get('Content-Type')).not.toContain('application/problem+json');
    expect(res.headers.get('X-RateLimit-Limit')).toBe('6000');
    expect(res.headers.get('X-RateLimit-Remaining')).toBe('0');
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);

    const body = (await res.json()) as any;
    expect(body).toEqual({ error: MESSAGES_ID.QUOTA_API_MONTHLY_EXCEEDED });
  });

  it('rejects burst limit immediately without consuming monthly quota', async () => {
    setupAuthMocks(['read'], { plan: 'free', activeAccountsCount: 1 });
    const burstResetIso = new Date(Date.now() + 20_000).toISOString();

    mockRpc.mockImplementation(async (fnName: string) => {
      if (fnName === 'increment_api_rate_limit') {
        return {
          data: [{ allowed: false, current_count: 121, remaining: 0, reset_at: burstResetIso }],
          error: null,
        };
      }
      return { data: null, error: null };
    });

    const app = buildTestApp();
    const res = await app.request(
      'http://localhost/v1/api/test',
      { headers: { Authorization: `Bearer ${RAW_TOKEN}` } },
      TEST_ENV
    );

    expect(res.status).toBe(429);
    expect(res.headers.get('X-RateLimit-Limit')).toBe('120');
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRpc).not.toHaveBeenCalledWith('increment_monthly_api_quota', expect.anything());
  });

  it('rejects when social_accounts query errors', async () => {
    setupAuthMocks(['read'], { socialAccountsError: true });
    const burstResetIso = new Date(Date.now() + 45_000).toISOString();
    mockRpc.mockResolvedValue({
      data: [{ allowed: true, current_count: 1, remaining: 119, reset_at: burstResetIso }],
      error: null,
    });

    const app = buildTestApp();
    const resWithSocialErr = await app.request(
      'http://localhost/v1/api/test',
      { headers: { Authorization: `Bearer ${RAW_TOKEN}` } },
      TEST_ENV
    );
    expect(resWithSocialErr.status).toBe(503);
    expect(mockRpc).not.toHaveBeenCalledWith('increment_monthly_api_quota', expect.anything());

  });

  it('rejects when monthly quota accounting fails', async () => {
    setupAuthMocks(['read']);
    mockRpc.mockImplementation(async (name: string) => name === 'increment_monthly_api_quota'
      ? { data: null, error: { message: 'database unavailable' } }
      : { data: [{ allowed: true, remaining: 119, reset_at: new Date(Date.now() + 45_000).toISOString() }], error: null });
    const res = await buildTestApp().request('http://localhost/v1/api/test', { headers: { Authorization: `Bearer ${RAW_TOKEN}` } }, TEST_ENV);
    expect(res.status).toBe(503);
  });

  it('allows a request without workspace context', async () => {
    setupAuthMocks(['read']);
    mockRpc.mockResolvedValue({ data: [{ allowed: true, remaining: 119, reset_at: new Date(Date.now() + 45_000).toISOString() }], error: null });
    const noWorkspaceApp = new Hono<AppEnv>();
    noWorkspaceApp.use('/v1/api/*', async (c, next) => {
      c.set('agentToken', { id: TOKEN_ID, workspaceId: WS_ID, scopes: ['read'] });
      c.set('supabaseAdmin', { from: mockFrom, rpc: mockRpc } as any);
      await next();
    }, keyRateLimitMiddleware());
    noWorkspaceApp.get('/v1/api/test', (c) => c.json({ ok: true }));

    const resNoWs = await noWorkspaceApp.request('http://localhost/v1/api/test');
    expect(resNoWs.status).toBe(200);
  });
});
