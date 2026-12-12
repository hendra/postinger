import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@jadwaloka/db';
import { MESSAGES_ID, PLAN_DEFINITIONS } from '@jadwaloka/shared';
import { app } from '../index';
import { agentTokenAuthMiddleware } from '../middleware/agent-token-auth';
import type { AppEnv, Env } from '../types';
import {
  formatDateInTimezone,
  getUtcMonthWindow,
  getWorkspaceUsageSummary,
  resolveWorkspacePlanFields,
} from './plans';
import { hashAgentToken } from './agent-tokens';

const mockGetUser = mock();
const mockFrom = mock();
const mockRpc = mock();

const mockCreateSupabaseAdmin = mock(() => ({
  auth: { getUser: mockGetUser },
  from: mockFrom,
  rpc: mockRpc,
}));

const mockCreateSupabaseUser = mock(() => ({
  from: mockFrom,
}));

const TEST_ENV: Env = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  TOKEN_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  TIGRIS_ACCESS_KEY_ID: 'tid_test',
  TIGRIS_SECRET_ACCESS_KEY: 'tsec_test',
  TIGRIS_BUCKET: 'jadwaloka-media',
  MEDIA_PUBLIC_BASE_URL: 'https://media.jadwaloka.id',
  BREVO_API_KEY: 'xkeysib-test',
  BREVO_SENDER_EMAIL: 'noreply@jadwaloka.id',
  BREVO_SENDER_NAME: 'Jadwaloka.id',
  GOOGLE_CLIENT_ID: 'test-google-client-id',
  GOOGLE_CLIENT_SECRET: 'test-google-secret',
  META_APP_ID: 'test-meta-app-id',
  META_APP_SECRET: 'test-meta-app-secret',
  META_INSTAGRAM_LOGIN_CONFIG_ID: 'test-ig-config-id',
  TIKTOK_CLIENT_KEY: 'test-tiktok-client-key',
  TIKTOK_CLIENT_SECRET: 'test-tiktok-secret',
  THREADS_APP_ID: 'test-threads-app-id',
  THREADS_APP_SECRET: 'test-threads-app-secret',
  PINTEREST_APP_ID: 'test-pinterest-app-id',
  PINTEREST_APP_SECRET: 'test-pinterest-app-secret',
  SLACK_BOT_TOKEN: '',
  SLACK_CHANNEL_ID: '',
  SUPABASE_SIGNUP_WEBHOOK_SECRET: '',
};

const USER_ID = '11111111-1111-4111-8111-111111111111';
const OWNER_ID = '22222222-2222-4222-8222-222222222222';
const WS_ID = '33333333-3333-4333-8333-333333333333';
const TOKEN_ID = '44444444-4444-4444-8444-444444444444';

function createBuilder(result: { data?: unknown; error?: unknown; count?: number | null }) {
  const chain: Record<string, unknown> = {};
  const methods = [
    'select',
    'insert',
    'update',
    'upsert',
    'delete',
    'eq',
    'neq',
    'gt',
    'gte',
    'lt',
    'lte',
    'is',
    'in',
    'or',
    'order',
    'range',
    'limit',
    'single',
    'maybeSingle',
  ];
  for (const m of methods) {
    chain[m] = mock(() => chain);
  }
  chain.then = (resolve: (val: unknown) => unknown) => Promise.resolve(result).then(resolve);
  return chain;
}

describe('workspace plan resolution, usage summary & trial endpoints', () => {
  beforeEach(() => {
    mockGetUser.mockReset();
    mockFrom.mockReset();
    mockRpc.mockReset();
    mockCreateSupabaseAdmin.mockClear();
    mockCreateSupabaseUser.mockClear();
    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation(mockCreateSupabaseAdmin as any);
    spyOn(dbModule, 'createSupabaseUser').mockImplementation(mockCreateSupabaseUser as any);
    mockGetUser.mockResolvedValue({
      data: { user: { id: USER_ID, email: 'owner@jadwaloka.id' } },
      error: null,
    });
    mockRpc.mockResolvedValue({
      data: [
        {
          allowed: true,
          current_count: 1,
          remaining: 119,
          reset_at: new Date(Date.now() + 60_000).toISOString(),
        },
      ],
      error: null,
    });
  });

  afterEach(() => {
    mock.restore();
  });

  it('resolveWorkspacePlanFields defaults minimal rows to free/active and falls back expired trials to free', () => {
    expect(resolveWorkspacePlanFields(null)).toEqual({
      plan: 'free',
      rawPlan: 'free',
      planStatus: 'active',
      trialEndsAt: null,
      planExpiresAt: null,
      trialUsedPlans: [],
    });

    const expired = resolveWorkspacePlanFields(
      {
        plan: 'pro',
        plan_status: 'trialing',
        trial_ends_at: '2026-12-01T00:00:00.000Z',
        trial_used_plans: ['pro'],
      },
      new Date('2026-12-07T00:00:00.000Z')
    );
    expect(expired).toEqual({
      plan: 'free',
      rawPlan: 'pro',
      planStatus: 'expired',
      trialEndsAt: '2026-12-01T00:00:00.000Z',
      planExpiresAt: null,
      trialUsedPlans: ['pro'],
    });
  });

  it('formats usage date in workspace timezone and UTC month window accurately', () => {
    const instant = new Date('2026-12-07T18:30:00.000Z');
    expect(formatDateInTimezone(instant, 'Asia/Jakarta')).toBe('2026-12-08');
    expect(formatDateInTimezone(instant, 'Invalid/Zone')).toBe('2026-12-08');
    expect(getUtcMonthWindow(instant)).toEqual({
      monthKey: '2026-12',
      monthStart: '2026-12-01T00:00:00.000Z',
      monthEnd: '2027-01-01T00:00:00.000Z',
    });
  });

  it('getWorkspaceUsageSummary computes usage counts and minimum 1x API pool multiplier for 0 accounts', async () => {
    const mockDb = {
      from: (table: string) => {
        if (table === 'workspaces') {
          return createBuilder({
            data: {
              id: WS_ID,
              name: 'Personal',
              owner_user_id: USER_ID,
              plan: 'free',
              plan_status: 'active',
              trial_started_at: null,
              trial_ends_at: null,
              plan_expires_at: null,
              trial_used_plans: [],
            },
            error: null,
          });
        }
        if (table === 'profiles') {
          return createBuilder({ data: { id: USER_ID, timezone: 'Asia/Jakarta', trial_used_plans: [] }, error: null });
        }
        if (table === 'workspace_members') {
          return createBuilder({ data: [{ user_id: USER_ID }], count: 1, error: null });
        }
        if (table === 'workspace_invitations') {
          return createBuilder({ data: [], count: 0, error: null });
        }
        if (table === 'social_accounts') {
          return createBuilder({ data: [], count: 0, error: null });
        }
        if (table === 'workspace_daily_post_usage') {
          return createBuilder({ data: { post_count: 6 }, error: null });
        }
        if (table === 'workspace_agent_tokens') {
          return createBuilder({ data: [{ id: 'tok-1', expires_at: null, revoked_at: null }], count: 1, error: null });
        }
        if (table === 'api_rate_limits') {
          return createBuilder({ data: { request_count: 42 }, error: null });
        }
        return createBuilder({ data: null, error: null });
      },
    };

    const summary = await getWorkspaceUsageSummary(
      mockDb,
      WS_ID,
      'Asia/Jakarta',
      new Date('2026-12-07T10:00:00.000Z')
    );

    expect(summary.plan).toBe('free');
    expect(summary.limits).toEqual(PLAN_DEFINITIONS.free);
    expect(summary.usage).toEqual({
      users: 1,
      socialAccounts: 0,
      socialAccountsPerPlatform: {},
      workspaces: 1,
      postsToday: 6,
      postsTodayDate: '2026-12-07',
      publicationsThisMonth: 0,
      activeScheduledPublications: 0,
      timezone: 'Asia/Jakarta',
      apiKeys: 1,
      aiCreditsUsedThisMonth: 0,
      storageBytesUsed: 0,
      apiRequestsThisMonth: 42,
      apiRequestsLimit: 5000,
      month: '2026-12',
    });
  });

  it('GET /v1/workspaces/:id/usage returns plan limits and current usage counts', async () => {
    const futureTrialEnd = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString();
    const futureInviteExpiry = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
    const pastInviteExpiry = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();

    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_members') {
        return createBuilder({
          data: [
            { user_id: USER_ID, role: 'owner' },
            { user_id: 'u-2', role: 'member' },
          ],
          count: 2,
          error: null,
        });
      }
      if (table === 'workspaces') {
        return createBuilder({
          data: {
            id: WS_ID,
            name: 'Agency WS',
            owner_user_id: USER_ID,
            plan: 'plus',
            plan_status: 'trialing',
            trial_started_at: '2026-12-01T00:00:00.000Z',
            trial_ends_at: futureTrialEnd,
            plan_expires_at: null,
            trial_used_plans: ['plus'],
          },
          error: null,
        });
      }
      if (table === 'profiles') {
        return createBuilder({
          data: { id: USER_ID, timezone: 'Asia/Makassar', trial_used_plans: ['plus'] },
          error: null,
        });
      }
      if (table === 'workspace_invitations') {
        return createBuilder({
          data: [
            { id: 'inv-1', status: 'pending', expires_at: futureInviteExpiry },
            { id: 'inv-expired', status: 'pending', expires_at: pastInviteExpiry },
          ],
          error: null,
        });
      }
      if (table === 'social_accounts') {
        return createBuilder({
          data: [
            { id: 'acc-1', status: 'connected' },
            { id: 'acc-2', status: 'expired' },
            { id: 'acc-3', status: 'error' },
            { id: 'acc-4', status: 'connected' },
          ],
          error: null,
        });
      }
      if (table === 'workspace_daily_post_usage') {
        return createBuilder({ data: { post_count: 11 }, error: null });
      }
      if (table === 'workspace_agent_tokens') {
        return createBuilder({
          data: [
            { id: 'tok-1', expires_at: null, revoked_at: null },
            { id: 'tok-2', expires_at: futureInviteExpiry, revoked_at: null },
            { id: 'tok-expired', expires_at: pastInviteExpiry, revoked_at: null },
          ],
          error: null,
        });
      }
      if (table === 'api_rate_limits') {
        return createBuilder({ data: { request_count: 345 }, error: null });
      }
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request(
      `http://localhost/v1/workspaces/${WS_ID}/usage`,
      { method: 'GET', headers: { Authorization: 'Bearer valid-jwt' } },
      TEST_ENV
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.workspaceId).toBe(WS_ID);
    expect(body.plan).toBe('plus');
    expect(body.planStatus).toBe('trialing');
    expect(body.trialUsedPlans).toEqual(['plus']);
    expect(body.limits).toEqual(PLAN_DEFINITIONS.plus);
    expect(body.usage).toMatchObject({
      users: 3, // 2 active members + 1 non-expired pending invitation
      socialAccounts: 4,
      postsToday: 11,
      timezone: 'Asia/Makassar',
      apiKeys: 2, // 2 non-expired, non-revoked tokens
      apiRequestsThisMonth: 345,
      apiRequestsLimit: 30000, // fixed monthly API quota for Plus
    });
  });

  it('GET /v1/workspaces/:id/usage returns 403 for non-members', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_members') {
        return createBuilder({ data: null, error: null });
      }
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request(
      `http://localhost/v1/workspaces/${WS_ID}/usage`,
      { method: 'GET', headers: { Authorization: 'Bearer valid-jwt' } },
      TEST_ENV
    );

    expect(res.status).toBe(403);
  });

  it('POST /v1/workspaces/:id/trial starts a 14-day trial for eligible free workspace and records workspaces + profiles trial_used_plans', async () => {
    const wsUpdatePayloads: any[] = [];
    const profileUpdatePayloads: any[] = [];

    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_members') {
        return createBuilder({ data: { role: 'owner' }, error: null });
      }
      if (table === 'workspaces') {
        const builder = createBuilder({
          data: {
            id: WS_ID,
            name: 'My Workspace',
            owner_user_id: USER_ID,
            plan: 'free',
            plan_status: 'active',
            trial_started_at: null,
            trial_ends_at: null,
            plan_expires_at: null,
            trial_used_plans: [],
          },
          error: null,
        });
        const origUpdate = builder.update as any;
        builder.update = mock((payload: any) => {
          wsUpdatePayloads.push(payload);
          return origUpdate(payload);
        });
        return builder;
      }
      if (table === 'profiles') {
        const builder = createBuilder({
          data: { id: USER_ID, trial_used_plans: [] },
          error: null,
        });
        const origUpdate = builder.update as any;
        builder.update = mock((payload: any) => {
          profileUpdatePayloads.push(payload);
          return origUpdate(payload);
        });
        return builder;
      }
      return createBuilder({ data: null, error: null });
    });

    const beforeMs = Date.now();
    const res = await app.request(
      `http://localhost/v1/workspaces/${WS_ID}/trial`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ plan: 'pro' }),
      },
      TEST_ENV
    );
    const afterMs = Date.now();

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.ok).toBe(true);
    expect(body.workspace.plan).toBe('pro');
    expect(body.workspace.planStatus).toBe('trialing');
    expect(body.workspace.trialUsedPlans).toEqual(['pro']);
    expect(body.limits).toEqual(PLAN_DEFINITIONS.pro);

    expect(wsUpdatePayloads).toHaveLength(1);
    expect(wsUpdatePayloads[0]).toMatchObject({
      plan: 'pro',
      plan_status: 'trialing',
      plan_expires_at: null,
      trial_used_plans: ['pro'],
    });
    const endsMs = Date.parse(wsUpdatePayloads[0].trial_ends_at);
    const expectedMin = beforeMs + 14 * 24 * 60 * 60 * 1000 - 1000;
    const expectedMax = afterMs + 14 * 24 * 60 * 60 * 1000 + 1000;
    expect(endsMs).toBeGreaterThanOrEqual(expectedMin);
    expect(endsMs).toBeLessThanOrEqual(expectedMax);

    expect(profileUpdatePayloads).toHaveLength(1);
    expect(profileUpdatePayloads[0]).toMatchObject({
      trial_used_plans: ['pro'],
    });
  });

  it('POST /v1/workspaces/:id/trial returns 409 if workspace trial_used_plans already includes requested plan', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_members') {
        return createBuilder({ data: { role: 'owner' }, error: null });
      }
      if (table === 'workspaces') {
        return createBuilder({
          data: {
            id: WS_ID,
            name: 'My Workspace',
            owner_user_id: USER_ID,
            plan: 'plus',
            plan_status: 'trialing',
            trial_started_at: '2026-11-01T00:00:00.000Z',
            trial_ends_at: '2026-11-15T00:00:00.000Z', // expired
            plan_expires_at: null,
            trial_used_plans: ['plus'],
          },
          error: null,
        });
      }
      if (table === 'profiles') {
        return createBuilder({
          data: { id: USER_ID, trial_used_plans: ['plus'] },
          error: null,
        });
      }
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request(
      `http://localhost/v1/workspaces/${WS_ID}/trial`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ plan: 'plus' }),
      },
      TEST_ENV
    );

    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe(MESSAGES_ID.TRIAL_NOT_ELIGIBLE);
  });

  it('POST /v1/workspaces/:id/trial returns 409 if owner profile trial_used_plans already includes requested plan', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_members') {
        return createBuilder({ data: { role: 'owner' }, error: null });
      }
      if (table === 'workspaces') {
        return createBuilder({
          data: {
            id: WS_ID,
            name: 'Second Workspace',
            owner_user_id: USER_ID,
            plan: 'free',
            plan_status: 'active',
            trial_started_at: null,
            trial_ends_at: null,
            plan_expires_at: null,
            trial_used_plans: [],
          },
          error: null,
        });
      }
      if (table === 'profiles') {
        return createBuilder({
          data: { id: USER_ID, trial_used_plans: ['pro'] },
          error: null,
        });
      }
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request(
      `http://localhost/v1/workspaces/${WS_ID}/trial`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ plan: 'pro' }),
      },
      TEST_ENV
    );

    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe(MESSAGES_ID.TRIAL_NOT_ELIGIBLE);
  });

  it('POST /v1/workspaces/:id/trial returns 409 if workspace is already on an active or trialing paid plan', async () => {
    const futureExpiry = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000).toISOString();

    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_members') {
        return createBuilder({ data: { role: 'owner' }, error: null });
      }
      if (table === 'workspaces') {
        return createBuilder({
          data: {
            id: WS_ID,
            name: 'Paid Workspace',
            owner_user_id: USER_ID,
            plan: 'plus',
            plan_status: 'active',
            trial_started_at: null,
            trial_ends_at: null,
            plan_expires_at: futureExpiry,
            trial_used_plans: [],
          },
          error: null,
        });
      }
      if (table === 'profiles') {
        return createBuilder({ data: { id: USER_ID, trial_used_plans: [] }, error: null });
      }
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request(
      `http://localhost/v1/workspaces/${WS_ID}/trial`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ plan: 'pro' }),
      },
      TEST_ENV
    );

    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe(MESSAGES_ID.TRIAL_ALREADY_ACTIVE);
  });

  it('POST /v1/workspaces/:id/trial returns 403 for non-owner members (admin or member)', async () => {
    for (const role of ['admin', 'member']) {
      mockFrom.mockImplementation((table: string) => {
        if (table === 'workspace_members') {
          return createBuilder({ data: { role }, error: null });
        }
        return createBuilder({ data: null, error: null });
      });

      const res = await app.request(
        `http://localhost/v1/workspaces/${WS_ID}/trial`,
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer valid-jwt',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ plan: 'plus' }),
        },
        TEST_ENV
      );

      expect(res.status).toBe(403);
    }
  });

  it('POST /v1/workspaces/:id/trial returns 400 for invalid plan payload', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_members') {
        return createBuilder({ data: { role: 'owner' }, error: null });
      }
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request(
      `http://localhost/v1/workspaces/${WS_ID}/trial`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ plan: 'free' }),
      },
      TEST_ENV
    );

    expect(res.status).toBe(400);
  });

  it('GET /v1/me embeds resolved workspace plan summary alongside backward-compatible workspace object', async () => {
    const futureTrialEnd = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_members') {
        return createBuilder({
          data: {
            role: 'owner',
            workspace_id: WS_ID,
            workspaces: {
              id: WS_ID,
              name: 'Pro Trial WS',
              plan: 'pro',
              plan_status: 'trialing',
              trial_ends_at: futureTrialEnd,
              plan_expires_at: null,
              trial_used_plans: ['pro'],
            },
          },
          error: null,
        });
      }
      if (table === 'profiles') {
        return createBuilder({
          data: {
            id: USER_ID,
            email: 'owner@jadwaloka.id',
            full_name: 'Owner',
            role: 'user',
            timezone: 'Asia/Jakarta',
            active_workspace_id: WS_ID,
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:00:00Z',
          },
          error: null,
        });
      }
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request(
      'http://localhost/v1/me',
      { method: 'GET', headers: { Authorization: 'Bearer valid-jwt' } },
      TEST_ENV
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.workspace).toEqual({
      id: WS_ID,
      name: 'Pro Trial WS',
      role: 'owner',
      isReadOnly: false,
    });
    expect(body.plan).toEqual({
      id: 'pro',
      rawPlan: 'pro',
      status: 'trialing',
      trialEndsAt: futureTrialEnd,
      planExpiresAt: null,
      trialUsedPlans: ['pro'],
      limits: PLAN_DEFINITIONS.pro,
    });
  });

  it('agentTokenAuthMiddleware resolves effective plan and handles expired trial fallback on /v1/api/accounts', async () => {
    const rawToken = 'pst_testtoken_1234567890abcdef1234567890abcdef';
    const tokenHash = await hashAgentToken(rawToken);

    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_agent_tokens') {
        return createBuilder({
          data: {
            id: TOKEN_ID,
            workspace_id: WS_ID,
            created_by: OWNER_ID,
            scopes: ['read'],
            expires_at: null,
            revoked_at: null,
            token_hash: tokenHash,
          },
          error: null,
        });
      }
      if (table === 'workspace_members') {
        return createBuilder({ data: { role: 'owner' }, error: null });
      }
      if (table === 'profiles') {
        return createBuilder({ data: { email: 'owner@jadwaloka.id', role: 'user' }, error: null });
      }
      if (table === 'workspaces') {
        return createBuilder({
          data: {
            id: WS_ID,
            name: 'Expired Trial WS',
            plan: 'plus',
            plan_status: 'trialing',
            trial_ends_at: '2026-01-01T00:00:00.000Z',
            plan_expires_at: null,
            trial_used_plans: ['plus'],
          },
          error: null,
        });
      }
      if (table === 'social_accounts') {
        return createBuilder({ data: [], error: null });
      }
      return createBuilder({ data: null, error: null });
    });

    const probeApp = new Hono<AppEnv>();
    probeApp.use('*', agentTokenAuthMiddleware);
    probeApp.get('/probe', (c) => c.json({ workspace: c.get('workspace') }));

    const probeRes = await probeApp.request(
      'http://localhost/probe',
      { method: 'GET', headers: { Authorization: `Bearer ${rawToken}` } },
      TEST_ENV
    );
    expect(probeRes.status).toBe(200);
    const probeBody = (await probeRes.json()) as any;
    expect(probeBody.workspace).toEqual({
      id: WS_ID,
      name: 'Expired Trial WS',
      role: 'owner',
      plan: 'free',
      rawPlan: 'plus',
      planStatus: 'expired',
      trialEndsAt: '2026-01-01T00:00:00.000Z',
      planExpiresAt: null,
      trialUsedPlans: ['plus'],
    });

    const res = await app.request(
      'http://localhost/v1/api/accounts',
      { method: 'GET', headers: { Authorization: `Bearer ${rawToken}` } },
      TEST_ENV
    );

    expect(res.status).toBe(200);
  });

  it('POST /v1/workspaces/:id/trial supports plus plan and allows pro trial after expired standard trial', async () => {
    const wsUpdatePayloads: any[] = [];
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_members') {
        return createBuilder({ data: { role: 'owner' }, error: null });
      }
      if (table === 'workspaces') {
        const builder = createBuilder({
          data: {
            id: WS_ID,
            name: 'Expired Standard WS',
            owner_user_id: USER_ID,
            plan: 'plus',
            plan_status: 'trialing',
            trial_started_at: '2026-01-01T00:00:00.000Z',
            trial_ends_at: '2026-01-15T00:00:00.000Z',
            plan_expires_at: null,
            trial_used_plans: ['plus'],
          },
          error: null,
        });
        const origUpdate = builder.update as any;
        builder.update = mock((payload: any) => {
          wsUpdatePayloads.push(payload);
          return origUpdate(payload);
        });
        return builder;
      }
      if (table === 'profiles') {
        return createBuilder({ data: { id: USER_ID, trial_used_plans: ['plus'] }, error: null });
      }
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request(
      `http://localhost/v1/workspaces/${WS_ID}/trial`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ plan: 'pro' }),
      },
      TEST_ENV
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.workspace.plan).toBe('pro');
    expect(body.workspace.trialUsedPlans).toEqual(['plus', 'pro']);
    expect(wsUpdatePayloads[0].trial_used_plans).toEqual(['plus', 'pro']);
  });

  it('POST /v1/workspaces/:id/trial fails closed with 404 when owner profile is missing', async () => {
    const wsUpdatePayloads: any[] = [];
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_members') {
        return createBuilder({ data: { role: 'owner' }, error: null });
      }
      if (table === 'workspaces') {
        const builder = createBuilder({
          data: {
            id: WS_ID,
            name: 'Free WS',
            owner_user_id: USER_ID,
            plan: 'free',
            plan_status: 'active',
            trial_started_at: null,
            trial_ends_at: null,
            plan_expires_at: null,
            trial_used_plans: [],
            updated_at: '2026-12-01T00:00:00.000Z',
          },
          error: null,
        });
        const origUpdate = builder.update as any;
        builder.update = mock((payload: any) => {
          wsUpdatePayloads.push(payload);
          return origUpdate(payload);
        });
        return builder;
      }
      if (table === 'profiles') {
        return createBuilder({ data: null, error: null });
      }
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request(
      `http://localhost/v1/workspaces/${WS_ID}/trial`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ plan: 'plus' }),
      },
      TEST_ENV
    );

    expect(res.status).toBe(404);
    expect(wsUpdatePayloads).toHaveLength(0);
  });

  it('POST /v1/workspaces/:id/trial returns 409 on workspaces optimistic concurrency conflict without updating profiles', async () => {
    const profileUpdatePayloads: any[] = [];
    let wsCall = 0;

    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_members') {
        return createBuilder({ data: { role: 'owner' }, error: null });
      }
      if (table === 'workspaces') {
        wsCall += 1;
        if (wsCall === 1) {
          return createBuilder({
            data: {
              id: WS_ID,
              name: 'Free WS',
              owner_user_id: USER_ID,
              plan: 'free',
              plan_status: 'active',
              trial_started_at: null,
              trial_ends_at: null,
              plan_expires_at: null,
              trial_used_plans: [],
              updated_at: '2026-12-01T00:00:00.000Z',
            },
            error: null,
          });
        }
        // Concurrent update won: 0 rows matched
        return createBuilder({ data: null, error: null });
      }
      if (table === 'profiles') {
        const builder = createBuilder({
          data: { id: USER_ID, trial_used_plans: [], updated_at: '2026-12-01T00:00:00.000Z' },
          error: null,
        });
        const origUpdate = builder.update as any;
        builder.update = mock((payload: any) => {
          profileUpdatePayloads.push(payload);
          return origUpdate(payload);
        });
        return builder;
      }
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request(
      `http://localhost/v1/workspaces/${WS_ID}/trial`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ plan: 'plus' }),
      },
      TEST_ENV
    );

    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe(MESSAGES_ID.TRIAL_ALREADY_ACTIVE);
    expect(profileUpdatePayloads).toHaveLength(0);
  });

  it('returns 409 when another workspace claimed the owner trial concurrently', async () => {
    let workspaceCalls = 0;
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner' }, error: null });
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, trial_used_plans: [] }, error: null });
      if (table === 'workspaces') {
        workspaceCalls += 1;
        return createBuilder(workspaceCalls === 1
          ? { data: { id: WS_ID, owner_user_id: USER_ID, plan: 'free', plan_status: 'active', trial_used_plans: [] }, error: null }
          : { data: null, error: { code: 'PT409', message: 'owner has already used this plan trial' } });
      }
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request(`http://localhost/v1/workspaces/${WS_ID}/trial`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: 'plus' }),
    }, TEST_ENV);
    expect(res.status).toBe(409);
    expect((await res.json() as { error: string }).error).toBe(MESSAGES_ID.TRIAL_NOT_ELIGIBLE);
  });

  it('POST /v1/workspaces/:id/trial rolls back workspace and returns 409 on profiles optimistic concurrency conflict', async () => {
    const wsUpdatePayloads: any[] = [];

    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_members') {
        return createBuilder({ data: { role: 'owner' }, error: null });
      }
      if (table === 'workspaces') {
        const builder = createBuilder({
          data: {
            id: WS_ID,
            name: 'Free WS',
            owner_user_id: USER_ID,
            plan: 'free',
            plan_status: 'active',
            trial_started_at: null,
            trial_ends_at: null,
            plan_expires_at: null,
            trial_used_plans: [],
            updated_at: '2026-12-01T00:00:00.000Z',
          },
          error: null,
        });
        const origUpdate = builder.update as any;
        builder.update = mock((payload: any) => {
          wsUpdatePayloads.push(payload);
          return origUpdate(payload);
        });
        return builder;
      }
      if (table === 'profiles') {
        const builder = createBuilder({
          data: {
            id: USER_ID,
            role: 'user',
            trial_used_plans: [],
            updated_at: '2026-12-01T00:00:00.000Z',
          },
          error: null,
        });
        // Simulate concurrent profile update winning: 0 rows matched on update
        builder.update = mock(() => createBuilder({ data: null, error: null }));
        return builder;
      }
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request(
      `http://localhost/v1/workspaces/${WS_ID}/trial`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ plan: 'pro' }),
      },
      TEST_ENV
    );

    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe(MESSAGES_ID.TRIAL_NOT_ELIGIBLE);
    expect(wsUpdatePayloads).toHaveLength(2);
    expect(wsUpdatePayloads[0]).toMatchObject({ plan: 'pro', plan_status: 'trialing' });
    expect(wsUpdatePayloads[1]).toMatchObject({
      plan: 'free',
      plan_status: 'active',
      trial_started_at: null,
      trial_ends_at: null,
      plan_expires_at: null,
      trial_used_plans: [],
    });
  });
});
