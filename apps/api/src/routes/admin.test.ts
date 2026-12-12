import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@jadwaloka/db';
import {
  DAILY_PUBLISH_LIMITS,
  FREE_TIER_QUOTAS,
  MESSAGES_ID,
  PHASE1_PLATFORMS,
  PLAN_DEFINITIONS,
  PLATFORM_LABELS,
} from '@jadwaloka/shared';
import worker, { app } from '../index';
import type { Env } from '../types';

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

const BASE_ENV: Env = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  TOKEN_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  TIGRIS_ACCESS_KEY_ID: 'tid_test',
  TIGRIS_SECRET_ACCESS_KEY: 'tsec_test',
  TIGRIS_BUCKET: 'postinger-media',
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

const ADMIN_USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const NORMAL_USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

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
    'gte',
    'lt',
    'lte',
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

describe('apps/api admin routes & singleton c.env', () => {
  beforeEach(() => {
    mockGetUser.mockReset();
    mockFrom.mockReset();
    mockRpc.mockReset();
    mockCreateSupabaseAdmin.mockClear();
    mockCreateSupabaseUser.mockClear();
    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation(mockCreateSupabaseAdmin as any);
    spyOn(dbModule, 'createSupabaseUser').mockImplementation(mockCreateSupabaseUser as any);

    mockGetUser.mockResolvedValue({
      data: { user: { id: ADMIN_USER_ID, email: 'admin@jadwaloka.id' } },
      error: null,
    });
  });

  afterEach(() => {
    mock.restore();
  });

  it('returns 401 when Authorization header is missing', async () => {
    const res = await app.request('http://localhost/v1/admin/stats', { method: 'GET' }, BASE_ENV);
    expect(res.status).toBe(401);
  });

  it('returns 403 when authenticated user is not an admin', async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: NORMAL_USER_ID, email: 'user@jadwaloka.id' } },
      error: null,
    });
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') {
        return createBuilder({ data: { role: 'user' }, error: null });
      }
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request(
      'http://localhost/v1/admin/stats',
      {
        method: 'GET',
        headers: { Authorization: 'Bearer valid-user-jwt' },
      },
      BASE_ENV
    );
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe(MESSAGES_ID.FORBIDDEN);
  });

  it('GET /v1/admin/stats returns stats and shared limits metadata without extra admin client instantiation', async () => {
    const statsPayload = {
      total_users: 10,
      total_posts: 42,
      draft_posts: 4,
      pending_approval_posts: 3,
      scheduled_posts: 5,
      published_posts: 35,
      failed_posts: 2,
      total_social_accounts: 18,
      total_subscribers: 50,
      emails_sent_30d: 120,
    };

    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { role: 'admin' }, error: null });
      return createBuilder({ data: null, error: null });
    });

    mockRpc.mockImplementation((fn: string) => {
      if (fn === 'increment_api_rate_limit') {
        return Promise.resolve({
          data: [{ allowed: true, current_count: 1, remaining: 119, reset_at: new Date().toISOString() }],
          error: null,
        });
      }
      if (fn === 'get_admin_stats') {
        return Promise.resolve({ data: statsPayload, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    });

    const res = await app.request(
      'http://localhost/v1/admin/stats',
      {
        method: 'GET',
        headers: { Authorization: 'Bearer admin-jwt' },
      },
      BASE_ENV
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      stats: typeof statsPayload;
      limits: {
        platforms: readonly string[];
        platformLabels: Record<string, string>;
        maxAccountsPerPlatform: number;
        dailyPublishLimits: Record<string, number>;
        maxScheduledPostsPerMonth: number | null;
        plans: typeof PLAN_DEFINITIONS;
      };
    };

    expect(body.stats).toEqual(statsPayload);
    expect(body.limits.platforms).toEqual([...PHASE1_PLATFORMS]);
    expect(body.limits.platformLabels).toEqual(PLATFORM_LABELS);
    expect(body.limits.maxAccountsPerPlatform).toBe(FREE_TIER_QUOTAS.maxAccountsPerPlatform);
    expect(body.limits.dailyPublishLimits).toEqual(DAILY_PUBLISH_LIMITS);
    expect(body.limits.maxScheduledPostsPerMonth).toBe(FREE_TIER_QUOTAS.maxScheduledPostsPerMonth);
    expect(body.limits.plans).toEqual(PLAN_DEFINITIONS);
    // Only authMiddleware creates supabaseAdmin once per request
    expect(mockCreateSupabaseAdmin).toHaveBeenCalledTimes(1);
  });

  it('GET /v1/admin/posts filters platform in SQL via admin_list_post_ids and returns pagination metadata', async () => {
    const postId1 = '11111111-1111-4111-8111-111111111111';
    const hydratedPosts = [
      {
        id: postId1,
        user_id: NORMAL_USER_ID,
        caption: 'Threads post',
        scheduled_at: '2026-12-07T10:00:00Z',
        status: 'published',
        created_at: '2026-12-07T09:00:00Z',
        finalized_at: '2026-12-07T10:00:05Z',
        post_targets: [{ id: 't1', platform: 'threads', status: 'published', attempts: 1, last_error: null, social_accounts: null }],
      },
    ];

    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { role: 'admin' }, error: null });
      if (table === 'posts') return createBuilder({ data: hydratedPosts, error: null });
      return createBuilder({ data: null, error: null });
    });

    mockRpc.mockImplementation((fn: string, args: Record<string, unknown>) => {
      if (fn === 'increment_api_rate_limit') {
        return Promise.resolve({
          data: [{ allowed: true, current_count: 1, remaining: 119, reset_at: new Date().toISOString() }],
          error: null,
        });
      }
      if (fn === 'admin_list_post_ids') {
        expect(args).toEqual({
          p_status: 'published',
          p_platform: 'threads',
          p_user_id: null,
          p_limit: 1,
          p_offset: 0,
        });
        return Promise.resolve({
          data: [{ post_id: postId1, total_count: 3 }],
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    });

    const res = await app.request(
      'http://localhost/v1/admin/posts?platform=threads&status=published&limit=1&offset=0',
      {
        method: 'GET',
        headers: { Authorization: 'Bearer admin-jwt' },
      },
      BASE_ENV
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      posts: unknown[];
      total: number;
      limit: number;
      offset: number;
      hasMore: boolean;
    };
    expect(body.posts).toHaveLength(1);
    expect(body.total).toBe(3);
    expect(body.limit).toBe(1);
    expect(body.offset).toBe(0);
    expect(body.hasMore).toBe(true);
  });

  it('GET /v1/admin/posts preserves exact total when out-of-range offset returns an empty page', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { role: 'admin' }, error: null });
      return createBuilder({ data: null, error: null });
    });

    mockRpc.mockImplementation((fn: string, args: Record<string, unknown>) => {
      if (fn === 'increment_api_rate_limit') {
        return Promise.resolve({
          data: [{ allowed: true, current_count: 1, remaining: 119, reset_at: new Date().toISOString() }],
          error: null,
        });
      }
      if (fn === 'admin_list_post_ids') {
        expect(args).toEqual({
          p_status: null,
          p_platform: 'threads',
          p_user_id: null,
          p_limit: 20,
          p_offset: 100,
        });
        return Promise.resolve({
          data: [{ post_id: null, total_count: 3 }],
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    });

    const res = await app.request(
      'http://localhost/v1/admin/posts?platform=threads&limit=20&offset=100',
      {
        method: 'GET',
        headers: { Authorization: 'Bearer admin-jwt' },
      },
      BASE_ENV
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      posts: unknown[];
      total: number;
      limit: number;
      offset: number;
      hasMore: boolean;
    };
    expect(body).toEqual({
      posts: [],
      total: 3,
      limit: 20,
      offset: 100,
      hasMore: false,
    });
  });

  it('GET /v1/admin/posts returns 400 on invalid platform filter', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { role: 'admin' }, error: null });
      return createBuilder({ data: null, error: null });
    });
    mockRpc.mockResolvedValue({
      data: [{ allowed: true, current_count: 1, remaining: 119, reset_at: new Date().toISOString() }],
      error: null,
    });

    const res = await app.request(
      'http://localhost/v1/admin/posts?platform=myspace',
      {
        method: 'GET',
        headers: { Authorization: 'Bearer admin-jwt' },
      },
      BASE_ENV
    );
    expect(res.status).toBe(400);
  });

  it('GET /v1/admin/posts supports status=draft with nullable scheduled_at', async () => {
    const draftPostId = '22222222-2222-4222-8222-222222222222';
    const draftPosts = [
      {
        id: draftPostId,
        user_id: NORMAL_USER_ID,
        caption: 'Draft post',
        scheduled_at: null,
        status: 'draft',
        created_at: '2026-12-07T09:00:00Z',
        finalized_at: null,
        post_targets: [],
      },
    ];

    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { role: 'admin' }, error: null });
      if (table === 'posts') return createBuilder({ data: draftPosts, error: null });
      return createBuilder({ data: null, error: null });
    });

    mockRpc.mockImplementation((fn: string, args: Record<string, unknown>) => {
      if (fn === 'increment_api_rate_limit') {
        return Promise.resolve({
          data: [{ allowed: true, current_count: 1, remaining: 119, reset_at: new Date().toISOString() }],
          error: null,
        });
      }
      if (fn === 'admin_list_post_ids') {
        expect(args).toEqual({
          p_status: 'draft',
          p_platform: null,
          p_user_id: null,
          p_limit: 50,
          p_offset: 0,
        });
        return Promise.resolve({
          data: [{ post_id: draftPostId, total_count: 1 }],
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    });

    const res = await app.request(
      'http://localhost/v1/admin/posts?status=draft',
      {
        method: 'GET',
        headers: { Authorization: 'Bearer admin-jwt' },
      },
      BASE_ENV
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      posts: Array<{ id: string; status: string; scheduled_at: string | null }>;
      total: number;
    };
    expect(body.total).toBe(1);
    expect(body.posts).toHaveLength(1);
    expect(body.posts[0]).toMatchObject({
      id: draftPostId,
      status: 'draft',
      scheduled_at: null,
    });
  });

  it('GET /v1/admin/posts supports status=pending_approval', async () => {
    const pendingPostId = '33333333-3333-4333-8333-333333333333';
    const pendingPosts = [
      {
        id: pendingPostId,
        user_id: NORMAL_USER_ID,
        caption: 'Pending approval post',
        scheduled_at: null,
        status: 'pending_approval',
        created_at: '2026-12-07T09:30:00Z',
        finalized_at: null,
        post_targets: [{ id: 't2', platform: 'instagram', status: 'pending', attempts: 0, last_error: null, social_accounts: null }],
      },
    ];

    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { role: 'admin' }, error: null });
      if (table === 'posts') return createBuilder({ data: pendingPosts, error: null });
      return createBuilder({ data: null, error: null });
    });

    mockRpc.mockImplementation((fn: string, args: Record<string, unknown>) => {
      if (fn === 'increment_api_rate_limit') {
        return Promise.resolve({
          data: [{ allowed: true, current_count: 1, remaining: 119, reset_at: new Date().toISOString() }],
          error: null,
        });
      }
      if (fn === 'admin_list_post_ids') {
        expect(args).toEqual({
          p_status: 'pending_approval',
          p_platform: null,
          p_user_id: null,
          p_limit: 50,
          p_offset: 0,
        });
        return Promise.resolve({
          data: [{ post_id: pendingPostId, total_count: 1 }],
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    });

    const res = await app.request(
      'http://localhost/v1/admin/posts?status=pending_approval',
      {
        method: 'GET',
        headers: { Authorization: 'Bearer admin-jwt' },
      },
      BASE_ENV
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      posts: Array<{ id: string; status: string; scheduled_at: string | null }>;
      total: number;
    };
    expect(body.total).toBe(1);
    expect(body.posts).toHaveLength(1);
    expect(body.posts[0]).toMatchObject({
      id: pendingPostId,
      status: 'pending_approval',
      scheduled_at: null,
    });
  });

  it('GET /v1/admin/users returns exact total and hasMore pagination metadata', async () => {
    const users = [
      { id: ADMIN_USER_ID, email: 'admin@jadwaloka.id', full_name: 'Admin', role: 'admin', created_at: '2026-12-01T00:00:00Z' },
    ];
    let profileCalls = 0;
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') {
        profileCalls += 1;
        if (profileCalls === 1) {
          return createBuilder({ data: { role: 'admin' }, error: null });
        }
        return createBuilder({ data: users, error: null, count: 25 });
      }
      return createBuilder({ data: null, error: null });
    });
    mockRpc.mockResolvedValue({
      data: [{ allowed: true, current_count: 1, remaining: 119, reset_at: new Date().toISOString() }],
      error: null,
    });

    const res = await app.request(
      'http://localhost/v1/admin/users?limit=1&offset=0',
      {
        method: 'GET',
        headers: { Authorization: 'Bearer admin-jwt' },
      },
      BASE_ENV
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      users: unknown[];
      total: number;
      limit: number;
      offset: number;
      hasMore: boolean;
    };
    expect(body.users).toHaveLength(1);
    expect(body.total).toBe(25);
    expect(body.hasMore).toBe(true);
  });

  it('GET /v1/admin/publisher-status returns health metrics alongside backward-compatible fields', async () => {
    const health = {
      pending_due_targets: 2,
      stale_processing_targets: 1,
      failed_targets: 4,
      published_24h: 30,
      failed_24h: 3,
      failed_by_platform: { threads: 2, tiktok: 2 },
    };
    const lastLog = {
      id: 'log-1',
      created_at: '2026-12-07T11:55:00Z',
      status: 'success',
      platform: 'youtube',
      post_id: 'post-1',
      post_target_id: 'target-1',
      attempt: 1,
      error_message: null,
    };

    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { role: 'admin' }, error: null });
      if (table === 'publish_logs') return createBuilder({ data: lastLog, error: null });
      return createBuilder({ data: null, error: null });
    });

    mockRpc.mockImplementation((fn: string) => {
      if (fn === 'increment_api_rate_limit') {
        return Promise.resolve({
          data: [{ allowed: true, current_count: 1, remaining: 119, reset_at: new Date().toISOString() }],
          error: null,
        });
      }
      if (fn === 'get_admin_publisher_health') {
        return Promise.resolve({ data: health, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    });

    const res = await app.request(
      'http://localhost/v1/admin/publisher-status',
      {
        method: 'GET',
        headers: { Authorization: 'Bearer admin-jwt' },
      },
      BASE_ENV
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      lastPublishLog: typeof lastLog;
      health: typeof health;
      failedTargets: number;
      pendingDueTargets: number;
      checkedAt: string;
    };
    expect(body.lastPublishLog).toEqual(lastLog);
    expect(body.health).toEqual(health);
    expect(body.failedTargets).toBe(4);
    expect(body.pendingDueTargets).toBe(2);
    expect(typeof body.checkedAt).toBe('string');
  });

  it('singleton worker.fetch reads c.env dynamically per request without leaking origins across envs', async () => {
    const ctx = {
      waitUntil: () => {},
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;

    const envA: Env = { ...BASE_ENV, FRONTEND_APP_URL: 'https://staging-app.example.com' };
    const envB: Env = { ...BASE_ENV, FRONTEND_APP_URL: 'https://prod-app.example.com' };

    const resA = await worker.fetch(
      new Request('http://localhost/v1/health', {
        method: 'GET',
        headers: { Origin: 'https://staging-app.example.com' },
      }),
      envA,
      ctx
    );
    expect(resA.status).toBe(200);
    expect(resA.headers.get('Access-Control-Allow-Origin')).toBe('https://staging-app.example.com');

    // Second request with envB must NOT allow envA's origin
    const resBRejected = await worker.fetch(
      new Request('http://localhost/v1/health', {
        method: 'GET',
        headers: { Origin: 'https://staging-app.example.com' },
      }),
      envB,
      ctx
    );
    expect(resBRejected.status).toBe(200);
    expect(resBRejected.headers.get('Access-Control-Allow-Origin')).toBeNull();

    // Second request with envB's own origin must be allowed
    const resBAllowed = await worker.fetch(
      new Request('http://localhost/v1/health', {
        method: 'GET',
        headers: { Origin: 'https://prod-app.example.com' },
      }),
      envB,
      ctx
    );
    expect(resBAllowed.status).toBe(200);
    expect(resBAllowed.headers.get('Access-Control-Allow-Origin')).toBe('https://prod-app.example.com');
  });

  it('GET /v1/admin/workspaces returns workspaces with owner info, effective plan, and pagination metadata', async () => {
    const ws1Id = '44444444-4444-4444-8444-444444444444';
    const ws2Id = '55555555-5555-4555-8555-555555555555';
    const workspaceRows = [
      {
        id: ws1Id,
        name: 'Agency Alpha',
        slug: 'agency-alpha',
        owner_user_id: NORMAL_USER_ID,
        is_personal: false,
        plan: 'pro',
        plan_status: 'active',
        trial_started_at: null,
        trial_ends_at: null,
        plan_expires_at: '2027-01-01T00:00:00Z',
        trial_used_plans: ['plus'],
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-02T00:00:00Z',
        profiles: { id: NORMAL_USER_ID, email: 'owner@example.com', full_name: 'Owner Alpha' },
      },
      {
        id: ws2Id,
        name: 'Expired Trial Studio',
        slug: 'expired-trial',
        owner_user_id: ADMIN_USER_ID,
        is_personal: true,
        plan: 'plus',
        plan_status: 'trialing',
        trial_started_at: '2026-10-01T00:00:00Z',
        trial_ends_at: '2026-10-15T00:00:00Z',
        plan_expires_at: null,
        trial_used_plans: ['plus'],
        created_at: '2026-10-01T00:00:00Z',
        updated_at: '2026-10-01T00:00:00Z',
        profiles: { id: ADMIN_USER_ID, email: 'admin@jadwaloka.id', full_name: 'Admin' },
      },
    ];

    const workspacesBuilder = createBuilder({ data: workspaceRows, error: null, count: 5 });
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { role: 'admin' }, error: null });
      if (table === 'workspaces') return workspacesBuilder;
      return createBuilder({ data: null, error: null });
    });
    mockRpc.mockResolvedValue({
      data: [{ allowed: true, current_count: 1, remaining: 119, reset_at: new Date().toISOString() }],
      error: null,
    });

    const res = await app.request(
      'http://localhost/v1/admin/workspaces?q=alpha&plan=pro&limit=2&offset=0',
      {
        method: 'GET',
        headers: { Authorization: 'Bearer admin-jwt' },
      },
      BASE_ENV
    );

    expect(res.status).toBe(200);
    expect(workspacesBuilder.eq).toHaveBeenCalledWith('plan', 'pro');
    expect(workspacesBuilder.or).toHaveBeenCalledWith('name.ilike.%alpha%,slug.ilike.%alpha%');
    const body = (await res.json()) as {
      workspaces: Array<{
        id: string;
        name: string;
        owner_user_id: string;
        owner: { id: string; email: string | null; full_name: string | null } | null;
        plan: string;
        plan_status: string;
        effective_plan: string;
        effective_status: string;
        is_expired: boolean;
        trial_ends_at: string | null;
        plan_expires_at: string | null;
      }>;
      total: number;
      limit: number;
      offset: number;
      hasMore: boolean;
    };
    expect(body.total).toBe(5);
    expect(body.limit).toBe(2);
    expect(body.offset).toBe(0);
    expect(body.hasMore).toBe(true);
    expect(body.workspaces).toHaveLength(2);
    expect(body.workspaces[0]).toMatchObject({
      id: ws1Id,
      name: 'Agency Alpha',
      owner_user_id: NORMAL_USER_ID,
      owner: { id: NORMAL_USER_ID, email: 'owner@example.com', full_name: 'Owner Alpha' },
      plan: 'pro',
      plan_status: 'active',
      effective_plan: 'pro',
      effective_status: 'active',
      is_expired: false,
      plan_expires_at: '2027-01-01T00:00:00Z',
    });
    expect(body.workspaces[1]).toMatchObject({
      id: ws2Id,
      plan: 'plus',
      plan_status: 'trialing',
      effective_plan: 'free',
      effective_status: 'expired',
      is_expired: true,
      trial_ends_at: '2026-10-15T00:00:00Z',
    });
  });

  it('GET /v1/admin/workspaces returns 400 on invalid plan filter and 403 for non-admin', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { role: 'admin' }, error: null });
      return createBuilder({ data: null, error: null });
    });
    mockRpc.mockResolvedValue({
      data: [{ allowed: true, current_count: 1, remaining: 119, reset_at: new Date().toISOString() }],
      error: null,
    });

    const badFilterRes = await app.request(
      'http://localhost/v1/admin/workspaces?plan=enterprise',
      {
        method: 'GET',
        headers: { Authorization: 'Bearer admin-jwt' },
      },
      BASE_ENV
    );
    expect(badFilterRes.status).toBe(400);

    mockGetUser.mockResolvedValue({
      data: { user: { id: NORMAL_USER_ID, email: 'user@jadwaloka.id' } },
      error: null,
    });
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { role: 'user' }, error: null });
      return createBuilder({ data: null, error: null });
    });
    const nonAdminRes = await app.request(
      'http://localhost/v1/admin/workspaces',
      {
        method: 'GET',
        headers: { Authorization: 'Bearer user-jwt' },
      },
      BASE_ENV
    );
    expect(nonAdminRes.status).toBe(403);
  });

  it('PATCH /v1/admin/workspaces/:id/plan updates plan with default status and normalizes free plan', async () => {
    const wsId = '44444444-4444-4444-8444-444444444444';
    const proRow = {
      id: wsId,
      name: 'Agency Alpha',
      slug: 'agency-alpha',
      owner_user_id: NORMAL_USER_ID,
      is_personal: false,
      plan: 'pro',
      plan_status: 'active',
      trial_started_at: null,
      trial_ends_at: null,
      plan_expires_at: '2027-06-01T00:00:00Z',
      trial_used_plans: [],
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-07T12:00:00Z',
      profiles: { id: NORMAL_USER_ID, email: 'owner@example.com', full_name: 'Owner Alpha' },
    };
    const proBuilder = createBuilder({ data: proRow, error: null });

    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { role: 'admin' }, error: null });
      if (table === 'workspaces') return proBuilder;
      return createBuilder({ data: null, error: null });
    });
    mockRpc.mockResolvedValue({
      data: [{ allowed: true, current_count: 1, remaining: 119, reset_at: new Date().toISOString() }],
      error: null,
    });

    const proRes = await app.request(
      `http://localhost/v1/admin/workspaces/${wsId}/plan`,
      {
        method: 'PATCH',
        headers: {
          Authorization: 'Bearer admin-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          plan: 'pro',
          plan_expires_at: '2027-06-01T00:00:00Z',
        }),
      },
      BASE_ENV
    );

    expect(proRes.status).toBe(200);
    const proUpdateCall = mockRpc.mock.calls.find(([name]) => name === 'admin_update_workspace_plan');
    expect(proUpdateCall?.[1]).toMatchObject({
      p_workspace_id: wsId,
      p_plan: 'pro',
      p_plan_status: 'active',
      p_update_payload: expect.objectContaining({
        plan: 'pro',
        plan_status: 'active',
        plan_expires_at: '2027-06-01T00:00:00Z',
      }),
    });
    const proBody = (await proRes.json()) as { workspace: { plan: string; effective_plan: string } };
    expect(proBody.workspace.plan).toBe('pro');
    expect(proBody.workspace.effective_plan).toBe('pro');

    // Downgrading to free clears trial_ends_at and plan_expires_at and defaults plan_status to active
    const freeRow = {
      ...proRow,
      plan: 'free',
      plan_status: 'active',
      trial_ends_at: null,
      plan_expires_at: null,
    };
    const freeBuilder = createBuilder({ data: freeRow, error: null });
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { role: 'admin' }, error: null });
      if (table === 'workspaces') return freeBuilder;
      return createBuilder({ data: null, error: null });
    });

    const freeRes = await app.request(
      `http://localhost/v1/admin/workspaces/${wsId}/plan`,
      {
        method: 'PATCH',
        headers: {
          Authorization: 'Bearer admin-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          plan: 'free',
          plan_status: 'expired',
          trial_ends_at: '2027-01-01T00:00:00Z',
          plan_expires_at: '2027-02-01T00:00:00Z',
        }),
      },
      BASE_ENV
    );

    expect(freeRes.status).toBe(200);
    const freeUpdateCall = mockRpc.mock.calls.filter(([name]) => name === 'admin_update_workspace_plan').at(-1);
    expect(freeUpdateCall?.[1]).toMatchObject({
      p_workspace_id: wsId,
      p_plan: 'free',
      p_plan_status: 'active',
      p_update_payload: expect.objectContaining({
        plan: 'free',
        plan_status: 'active',
        trial_ends_at: null,
        plan_expires_at: null,
      }),
    });
  });

  it('PATCH /v1/admin/workspaces/:id/plan defaults trial_ends_at to +14 days and sets trial_started_at when trialing without trial_ends_at', async () => {
    const wsId = '44444444-4444-4444-8444-444444444444';
    const trialStartMs = Date.now();
    const expectedMinEndMs = trialStartMs + PLAN_DEFINITIONS.plus.trialDays * 24 * 60 * 60 * 1000 - 5_000;
    const expectedMaxEndMs = trialStartMs + PLAN_DEFINITIONS.plus.trialDays * 24 * 60 * 60 * 1000 + 60_000;
    const trialingRow = {
      id: wsId,
      name: 'Trial Studio',
      slug: 'trial-studio',
      owner_user_id: NORMAL_USER_ID,
      is_personal: false,
      plan: 'plus',
      plan_status: 'trialing',
      trial_started_at: new Date(trialStartMs).toISOString(),
      trial_ends_at: new Date(trialStartMs + 14 * 86_400_000).toISOString(),
      plan_expires_at: null,
      trial_used_plans: [],
      created_at: '2026-12-01T00:00:00Z',
      updated_at: new Date(trialStartMs).toISOString(),
      profiles: { id: NORMAL_USER_ID, email: 'owner@example.com', full_name: 'Owner' },
    };
    const trialBuilder = createBuilder({ data: trialingRow, error: null });

    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { role: 'admin' }, error: null });
      if (table === 'workspaces') return trialBuilder;
      return createBuilder({ data: null, error: null });
    });
    mockRpc.mockResolvedValue({
      data: [{ allowed: true, current_count: 1, remaining: 119, reset_at: new Date().toISOString() }],
      error: null,
    });

    const res = await app.request(
      `http://localhost/v1/admin/workspaces/${wsId}/plan`,
      {
        method: 'PATCH',
        headers: {
          Authorization: 'Bearer admin-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          plan: 'plus',
          plan_status: 'trialing',
          trial_ends_at: null,
        }),
      },
      BASE_ENV
    );

    expect(res.status).toBe(200);
    const updateCall = mockRpc.mock.calls.find(([name]) => name === 'admin_update_workspace_plan');
    expect(updateCall).toBeTruthy();
    const updateArg = (updateCall?.[1] as { p_update_payload: {
      plan: string;
      plan_status: string;
      trial_started_at: string;
      trial_ends_at: string;
    } }).p_update_payload;
    expect(updateArg.plan).toBe('plus');
    expect(updateArg.plan_status).toBe('trialing');
    expect(Date.parse(updateArg.trial_started_at)).not.toBeNaN();
    const endMs = Date.parse(updateArg.trial_ends_at);
    expect(endMs).toBeGreaterThanOrEqual(expectedMinEndMs);
    expect(endMs).toBeLessThanOrEqual(expectedMaxEndMs);

    const body = (await res.json()) as {
      workspace: { effective_plan: string; effective_status: string; is_expired: boolean };
    };
    expect(body.workspace).toMatchObject({
      effective_plan: 'plus',
      effective_status: 'trialing',
      is_expired: false,
    });
  });

  it('PATCH /v1/admin/workspaces/:id/plan validates UUID/body (400), admin role (403), and missing workspace (404)', async () => {
    const wsId = '44444444-4444-4444-8444-444444444444';
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { role: 'admin' }, error: null });
      if (table === 'workspaces') return createBuilder({ data: null, error: null });
      return createBuilder({ data: null, error: null });
    });
    mockRpc.mockResolvedValue({
      data: [{ allowed: true, current_count: 1, remaining: 119, reset_at: new Date().toISOString() }],
      error: null,
    });

    // Invalid plan -> 400
    const badPlanRes = await app.request(
      `http://localhost/v1/admin/workspaces/${wsId}/plan`,
      {
        method: 'PATCH',
        headers: { Authorization: 'Bearer admin-jwt', 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: 'enterprise' }),
      },
      BASE_ENV
    );
    expect(badPlanRes.status).toBe(400);

    // Invalid UUID -> 400
    const badIdRes = await app.request(
      'http://localhost/v1/admin/workspaces/not-a-uuid/plan',
      {
        method: 'PATCH',
        headers: { Authorization: 'Bearer admin-jwt', 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: 'pro' }),
      },
      BASE_ENV
    );
    expect(badIdRes.status).toBe(400);

    // Missing workspace -> 404
    const notFoundRes = await app.request(
      `http://localhost/v1/admin/workspaces/${wsId}/plan`,
      {
        method: 'PATCH',
        headers: { Authorization: 'Bearer admin-jwt', 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: 'plus' }),
      },
      BASE_ENV
    );
    expect(notFoundRes.status).toBe(404);

    // Non-admin -> 403
    mockGetUser.mockResolvedValue({
      data: { user: { id: NORMAL_USER_ID, email: 'user@jadwaloka.id' } },
      error: null,
    });
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { role: 'user' }, error: null });
      return createBuilder({ data: null, error: null });
    });
    const forbiddenRes = await app.request(
      `http://localhost/v1/admin/workspaces/${wsId}/plan`,
      {
        method: 'PATCH',
        headers: { Authorization: 'Bearer user-jwt', 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: 'pro' }),
      },
      BASE_ENV
    );
    expect(forbiddenRes.status).toBe(403);
  });
});
