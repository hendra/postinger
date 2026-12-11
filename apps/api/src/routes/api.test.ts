import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@postinger/db';
import { FREE_TIER_QUOTAS, MESSAGES_ID } from '@postinger/shared';
import { app } from '../index';
import type { Env } from '../types';

const mockGetUser = mock();
const mockFrom = mock();
const mockCreateSupabaseAdmin = mock(() => ({
  auth: { getUser: mockGetUser },
  from: mockFrom,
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
  TIGRIS_BUCKET: 'postinger-media',
  TIGRIS_ENDPOINT: 'https://fly.storage.tigris.dev',
  TIGRIS_REGION: 'auto',
  MEDIA_PUBLIC_BASE_URL: 'https://media.postinger.id',
  BREVO_API_KEY: 'xkeysib-test',
  BREVO_SENDER_EMAIL: 'noreply@postinger.id',
  BREVO_SENDER_NAME: 'Postinger.id',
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
const ACCOUNT_ID = '22222222-2222-4222-8222-222222222222';
const ASSET_ID = '33333333-3333-4333-8333-333333333333';
const POST_ID = '44444444-4444-4444-8444-444444444444';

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
    'in',
    'or',
    'order',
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

describe('apps/api core routes', () => {
  beforeEach(() => {
    mockGetUser.mockReset();
    mockFrom.mockReset();
    mockCreateSupabaseAdmin.mockClear();
    mockCreateSupabaseUser.mockClear();
    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation(mockCreateSupabaseAdmin as any);
    spyOn(dbModule, 'createSupabaseUser').mockImplementation(mockCreateSupabaseUser as any);
    mockGetUser.mockResolvedValue({
      data: { user: { id: USER_ID, email: 'user@postinger.id' } },
      error: null,
    });
  });

  afterEach(() => {
    mock.restore();
  });

  it('GET /v1/health returns 200 { ok: true } with Cache-Control header', async () => {
    const res = await app.request('http://localhost/v1/health', { method: 'GET' }, TEST_ENV);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(true);
    expect(res.headers.get('Cache-Control')).toContain('public');
    expect(res.headers.get('ETag')).toBeTruthy();
  });

  it('GET /v1/me returns profile and active workspace context with role', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_members') {
        return createBuilder({
          data: {
            role: 'member',
            workspace_id: 'ws-team',
            workspaces: { id: 'ws-team', name: 'Tim Marketing', is_personal: false, created_at: '2026-01-01T00:00:00Z' },
          },
          error: null,
        });
      }
      if (table === 'profiles') {
        return createBuilder({
          data: {
            id: USER_ID,
            email: 'user@postinger.id',
            full_name: 'Member Satu',
            role: 'user',
            timezone: 'Asia/Jakarta',
            active_workspace_id: 'ws-team',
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
    const body = (await res.json()) as {
      profile: { id: string; role: string };
      workspace: { id: string; name: string; role: string; isReadOnly: boolean };
    };
    expect(body.profile.id).toBe(USER_ID);
    expect(body.workspace).toEqual({
      id: 'ws-team',
      name: 'Tim Marketing',
      role: 'member',
      isReadOnly: false,
    });
  });

  it('POST /v1/subscribe validates email and subscribes via Brevo', async () => {
    const invalidRes = await app.request(
      'http://localhost/v1/subscribe',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'not-an-email' }),
      },
      TEST_ENV
    );
    expect(invalidRes.status).toBe(400);

    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'newsletter_subscribers') {
        return createBuilder({ data: { id: 'sub-1' }, error: null });
      }
      if (table === 'email_logs') {
        return createBuilder({ data: { id: 'log-1' }, error: null });
      }
      return createBuilder({ data: null, error: null });
    });

    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async () =>
      new Response(JSON.stringify({ messageId: '<msg-1@brevo>' }), { status: 201 })
    ) as unknown as typeof fetch;

    try {
      const res = await app.request(
        'http://localhost/v1/subscribe',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'halo@postinger.id' }),
        },
        TEST_ENV
      );
      expect(res.status).toBe(201);
      const body = (await res.json()) as { ok: boolean; message: string };
      expect(body.ok).toBe(true);
      expect(body.message).toBe(MESSAGES_ID.SUBSCRIBE_SUCCESS);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('POST /v1/uploads/presign returns 401 without Bearer token', async () => {
    const res = await app.request(
      'http://localhost/v1/uploads/presign',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: 'video.mp4',
          contentType: 'video/mp4',
          sizeBytes: 1024,
        }),
      },
      TEST_ENV
    );
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe(MESSAGES_ID.UNAUTHORIZED);
  });

  it('POST /v1/uploads/presign returns 400 for > 50 MB video', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'profiles') {
        return createBuilder({ data: { role: 'user' }, error: null });
      }
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request(
      'http://localhost/v1/uploads/presign',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-jwt',
        },
        body: JSON.stringify({
          filename: 'terlalu-besar.mp4',
          contentType: 'video/mp4',
          sizeBytes: FREE_TIER_QUOTAS.maxVideoBytes + 1,
        }),
      },
      TEST_ENV
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe(MESSAGES_ID.FILE_TOO_LARGE_VIDEO);
  });

  it('POST /v1/uploads/presign returns presigned PUT URL for valid request', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'profiles') {
        return createBuilder({ data: { role: 'user' }, error: null });
      }
      if (table === 'media_assets') {
        return createBuilder({
          data: {
            id: ASSET_ID,
            user_id: USER_ID,
            object_key: `uploads/${USER_ID}/clip.mp4`,
            content_type: 'video/mp4',
            size_bytes: 1024 * 1024,
            status: 'pending',
          },
          error: null,
        });
      }
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request(
      'http://localhost/v1/uploads/presign',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-jwt',
        },
        body: JSON.stringify({
          filename: 'clip.mp4',
          contentType: 'video/mp4',
          sizeBytes: 1024 * 1024,
        }),
      },
      TEST_ENV
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      uploadUrl: string;
      publicUrl: string;
      expiresIn: number;
      asset: { id: string; status: string };
    };
    expect(body.uploadUrl).toContain('X-Amz-Signature=');
    expect(body.uploadUrl).toContain('X-Amz-Expires=300');
    expect(body.publicUrl).toContain('https://media.postinger.id/');
    expect(body.expiresIn).toBe(300);
    expect(body.asset.id).toBe(ASSET_ID);
  });

  it('POST /v1/posts allows scheduling beyond the old monthly quota', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'profiles') return createBuilder({ data: { role: 'user' }, error: null });
      if (table === 'posts') return createBuilder({ data: { id: POST_ID, user_id: USER_ID, caption: 'Promo akhir bulan!', scheduled_at: '2026-12-15T10:00:00Z', status: 'scheduled', media_asset_ids: [], created_at:'',updated_at:'' }, count: 999, error: null });
      if (table === 'social_accounts') return createBuilder({ data: [{ id: ACCOUNT_ID, platform: 'facebook', status: 'connected' }], error: null });
      if (table === 'post_targets') return createBuilder({ data: [{ id: 't1' }], error: null });
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request('http://localhost/v1/posts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-jwt' },
      body: JSON.stringify({ caption: 'Promo akhir bulan!', scheduledAt: '2026-12-15T10:00:00Z', targetAccountIds: [ACCOUNT_ID] }),
    }, TEST_ENV);
    expect(res.status).toBe(201);
  });

  it('POST /v1/posts rejects mediaAssetIds not owned by user', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'profiles') {
        return createBuilder({ data: { role: 'user' }, error: null });
      }
      if (table === 'posts') {
        return createBuilder({ count: 0, error: null });
      }
      if (table === 'social_accounts') {
        return createBuilder({
          data: [{ id: ACCOUNT_ID, platform: 'instagram', status: 'connected' }],
          error: null,
        });
      }
      if (table === 'media_assets') {
        return createBuilder({ data: [], error: null });
      }
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request(
      'http://localhost/v1/posts',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-jwt',
        },
        body: JSON.stringify({
          caption: 'Post dengan media orang lain',
          scheduledAt: '2026-12-15T10:00:00Z',
          targetAccountIds: [ACCOUNT_ID],
          mediaAssetIds: [ASSET_ID],
        }),
      },
      TEST_ENV
    );

    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe(MESSAGES_ID.MEDIA_OWNERSHIP_INVALID);
  });

  it('GET /v1/posts returns cursor-paginated posts with embedded targets & safe social_accounts', async () => {
    const rows = [
      {
        id: POST_ID,
        user_id: USER_ID,
        caption: 'Konten terjadwal #1',
        media_asset_ids: [ASSET_ID],
        scheduled_at: '2026-12-15T10:00:00Z',
        status: 'scheduled',
        locked_at: null,
        created_at: '2026-12-03T10:00:00Z',
        updated_at: '2026-12-03T10:00:00Z',
        post_targets: [
          {
            id: '55555555-5555-4555-8555-555555555555',
            post_id: POST_ID,
            social_account_id: ACCOUNT_ID,
            platform: 'instagram',
            status: 'pending',
            attempts: 0,
            next_retry_at: null,
            external_post_id: null,
            last_error: null,
            published_at: null,
            social_accounts: {
              id: ACCOUNT_ID,
              platform: 'instagram',
              platform_account_id: 'ig_123',
              account_name: '@postinger.id',
              avatar_url: null,
              status: 'connected',
            },
          },
        ],
      },
      {
        id: '66666666-6666-4666-8666-666666666666',
        user_id: USER_ID,
        caption: 'Konten terjadwal #2',
        media_asset_ids: [],
        scheduled_at: '2026-12-14T10:00:00Z',
        status: 'scheduled',
        locked_at: null,
        created_at: '2026-12-03T09:00:00Z',
        updated_at: '2026-12-03T09:00:00Z',
        post_targets: [],
      },
    ];

    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'profiles') {
        return createBuilder({ data: { role: 'user' }, error: null });
      }
      if (table === 'posts') {
        return createBuilder({ data: rows, error: null });
      }
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request(
      'http://localhost/v1/posts?limit=1',
      {
        method: 'GET',
        headers: { Authorization: 'Bearer valid-jwt' },
      },
      TEST_ENV
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: Array<{
        id: string;
        post_targets: Array<{ social_accounts: Record<string, unknown> }>;
      }>;
      nextCursor: string | null;
    };

    expect(body.items).toHaveLength(1);
    expect(body.nextCursor).toBeTruthy();
    const account = body.items[0].post_targets[0].social_accounts;
    expect(account.account_name).toBe('@postinger.id');
    expect(account).not.toHaveProperty('encrypted_access_token');
    expect(account).not.toHaveProperty('encrypted_refresh_token');
  });

  it('GET /v1/posts rejects malformed or injection-attempt cursor with 400', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'profiles') {
        return createBuilder({ data: { role: 'user' }, error: null });
      }
      return createBuilder({ data: null, error: null });
    });

    const maliciousCursor = btoa(
      JSON.stringify({
        scheduled_at: '2026-12-01T00:00:00Z,id.eq.1',
        id: 'not-a-uuid',
      })
    );

    const res = await app.request(
      `http://localhost/v1/posts?cursor=${encodeURIComponent(maliciousCursor)}`,
      {
        method: 'GET',
        headers: { Authorization: 'Bearer valid-jwt' },
      },
      TEST_ENV
    );

    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe(MESSAGES_ID.INVALID_INPUT);
  });

  it('PATCH /v1/posts/:id allows moving schedule across months without monthly quota', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'profiles') return createBuilder({ data: { role: 'user' }, error: null });
      if (table === 'posts') return createBuilder({ data: { id: POST_ID, status: 'scheduled', scheduled_at: '2026-12-15T10:00:00Z', caption: 'c', updated_at: '' }, count: 999, error: null });
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request(`http://localhost/v1/posts/${POST_ID}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-jwt' },
      body: JSON.stringify({ scheduledAt: '2027-01-10T10:00:00Z' }),
    }, TEST_ENV);
    expect(res.status).toBe(200);
  });

  it('POST /v1/posts rolls back created post if post_targets insert fails', async () => {
    const deleteSpy = mock(() => createBuilder({ data: null, error: null }));
    let postsCallIndex = 0;

    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'profiles') {
        return createBuilder({ data: { role: 'user' }, error: null });
      }
      if (table === 'posts') {
        postsCallIndex += 1;
        if (postsCallIndex === 1) {
          // Insert post (no monthly quota check)
          return createBuilder({
            data: {
              id: POST_ID,
              user_id: USER_ID,
              caption: 'Rollback test',
              media_asset_ids: [],
              scheduled_at: '2026-12-15T10:00:00Z',
              status: 'scheduled',
            },
            error: null,
          });
        }
        // Rollback delete
        const rollbackChain = createBuilder({ data: null, error: null });
        rollbackChain.delete = deleteSpy;
        return rollbackChain;
      }
      if (table === 'social_accounts') {
        return createBuilder({
          data: [{ id: ACCOUNT_ID, platform: 'facebook', status: 'connected' }],
          error: null,
        });
      }
      if (table === 'post_targets') {
        const query = createBuilder({ data: null, error: null });
        query.insert = mock(() => createBuilder({ data: null, error: { message: 'insert failed' } }));
        return query;
      }
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request(
      'http://localhost/v1/posts',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-jwt',
        },
        body: JSON.stringify({
          caption: 'Rollback test',
          scheduledAt: '2026-12-15T10:00:00Z',
          targetAccountIds: [ACCOUNT_ID],
        }),
      },
      TEST_ENV
    );

    expect(res.status).toBe(500);
    expect(deleteSpy).toHaveBeenCalledTimes(1);
  });
});
