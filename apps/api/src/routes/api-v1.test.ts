import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@jadwaloka/db';
import * as publisherModule from '../cron/publisher';
import * as analyticsSyncModule from '../cron/analytics-sync';
import * as tigrisModule from '../lib/tigris';
import { app } from '../index';
import { ACCOUNT_ID, TEST_ENV, USER_ID, createBuilder } from '../test/helpers';

const TOKEN_RAW = 'pst_live_1234567890abcdef1234567890abcdef';
const TOKEN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WORKSPACE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const POST_ID = '44444444-4444-4444-8444-444444444444';
const POST_ID_2 = '44444444-4444-4444-8444-444444444445';
const TARGET_ID = '55555555-5555-4555-8555-555555555555';
const TARGET_ID_2 = '55555555-5555-4555-8555-555555555556';
const MEDIA_ID = '66666666-6666-4666-8666-666666666666';

const mockFrom = mock();
const mockRpc = mock();
const mockRunPublisher = mock(async () => ({
  claimed: 1,
  published: 1,
  failed: 0,
  deferred: 0,
  cleaned: 0,
}));
const mockSyncAnalytics = mock(async () => ({
  workspacesProcessed: 1,
  targetsSynced: 2,
  targetsFailed: 0,
  permissionRequired: 0,
}));

type AuthTokenState = {
  scopes: string[];
  role?: 'owner' | 'admin' | 'member';
  revokedAt?: string | null;
  expiresAt?: string | null;
};

function fakeExecutionCtx() {
  const waitUntil = mock<(promise: Promise<unknown>) => void>();
  return {
    ctx: { waitUntil, passThroughOnException: mock() } as unknown as ExecutionContext,
    waitUntil,
  };
}

function setupBaseSupabase(
  authState: AuthTokenState = { scopes: ['read', 'draft', 'schedule', 'publish'] },
  tableHandler?: (table: string, callIndex: number) => ReturnType<typeof createBuilder> | null
) {
  const counts: Record<string, number> = {};

  mockRpc.mockImplementation(async (fnName: string) => {
    if (fnName === 'increment_api_rate_limit') {
      return {
        data: [{ allowed: true, remaining: 119, reset_at: new Date(Date.now() + 60_000).toISOString() }],
        error: null,
      };
    }
    if (fnName === 'acquire_idempotency_key') {
      return {
        data: [{ state: 'acquired', response_status: null, response_body: null }],
        error: null,
      };
    }
    return { data: null, error: null };
  });

  mockFrom.mockImplementation((table: string) => {
    counts[table] = (counts[table] ?? 0) + 1;
    const callIdx = counts[table]!;

    if (tableHandler) {
      const custom = tableHandler(table, callIdx);
      if (custom) return custom;
    }

    if (table === 'workspace_agent_tokens') {
      return createBuilder({
        data: {
          id: TOKEN_ID,
          workspace_id: WORKSPACE_ID,
          created_by: USER_ID,
          scopes: authState.scopes,
          expires_at: authState.expiresAt ?? null,
          revoked_at: authState.revokedAt ?? null,
        },
        error: null,
      });
    }
    if (table === 'workspace_members') {
      return createBuilder({ data: { role: authState.role ?? 'owner' }, error: null });
    }
    if (table === 'profiles') {
      return createBuilder({ data: { email: 'agent@jadwaloka.id', role: 'user' }, error: null });
    }
    if (table === 'workspaces') {
      return createBuilder({ data: { id: WORKSPACE_ID, name: 'Test Workspace' }, error: null });
    }
    if (table === 'api_idempotency_keys') {
      return createBuilder({ data: null, error: null });
    }
    return createBuilder({ data: null, error: null });
  });
}

function apiHeaders(extra?: Record<string, string>) {
  return {
    Authorization: `Bearer ${TOKEN_RAW}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

async function expectProblem(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  expect(res.headers.get('content-type')).toContain('application/problem+json');
  const body = (await res.json()) as Record<string, unknown>;
  expect(body.status).toBe(status);
  expect(body.code).toBe(code);
  expect(typeof body.type).toBe('string');
  expect(typeof body.title).toBe('string');
  expect(typeof body.detail).toBe('string');
  expect(typeof body.instance).toBe('string');
  return body;
}

describe('/v1/api/* Workspace REST API', () => {
  beforeEach(() => {
    mockFrom.mockReset();
    mockRpc.mockReset();
    mockRunPublisher.mockClear();
    mockSyncAnalytics.mockClear();

    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation((() => ({
      from: mockFrom,
      rpc: (name: string, ...args: unknown[]) => name === 'increment_monthly_api_quota'
        ? Promise.resolve({ data: [{ allowed: true, remaining: 999, reset_at: new Date(Date.now() + 60_000).toISOString() }], error: null })
        : mockRpc(name, ...args),
    })) as any);
    spyOn(dbModule, 'createSupabaseUser').mockImplementation((() => ({
      from: mockFrom,
    })) as any);
    spyOn(publisherModule, 'runScheduledPublisher').mockImplementation((...args: any[]) =>
      (mockRunPublisher as any)(...args)
    );
    spyOn(analyticsSyncModule, 'syncWorkspaceAnalytics').mockImplementation((...args: any[]) =>
      (mockSyncAnalytics as any)(...args)
    );
    spyOn(tigrisModule, 'createPresignedGetUrl').mockImplementation(
      async ({ objectKey }: { objectKey: string }) => `https://tigris.test/get/${objectKey}`
    );
    spyOn(tigrisModule, 'createPresignedPutUrl').mockImplementation(
      async ({ objectKey }: { objectKey: string }) => `https://tigris.test/put/${objectKey}`
    );
    spyOn(tigrisModule, 'deleteTigrisObject').mockImplementation(async () => undefined);
    spyOn(tigrisModule, 'headTigrisObject').mockImplementation(async () => true);
  });

  afterEach(() => {
    mock.restore();
  });

  describe('Auth and Scope enforcement', () => {
    it('rejects REST scheduling to a disabled platform even with publish scope and fabricated consent', async () => {
      setupBaseSupabase({ scopes: ['read', 'draft', 'schedule', 'publish'] }, (table) => {
        if (table === 'social_accounts') {
          return createBuilder({ data: [{ id: ACCOUNT_ID, platform: 'pinterest', status: 'connected' }], error: null });
        }
        if (table === 'media_assets') {
          return createBuilder({ data: [{ id: MEDIA_ID, user_id: USER_ID, status: 'pending', content_type: 'image/jpeg', size_bytes: 100, object_key: 'uploads/u/p.jpg' }], error: null });
        }
        return null;
      });
      const res = await app.request('http://localhost/v1/api/posts', {
        method: 'POST',
        headers: apiHeaders(),
        body: JSON.stringify({
          caption: 'Ready for review',
          scheduledAt: '2030-01-01T00:00:00.000Z',
          targetAccountIds: [ACCOUNT_ID],
          mediaAssetIds: [MEDIA_ID],
          platformOptions: { pinterest: { boardId: 'b1', link: 'https://jadwaloka.id' } },
        }),
      }, TEST_ENV);
      await expectProblem(res, 409, 'PLATFORM_UNAVAILABLE');
      expect(mockRunPublisher).not.toHaveBeenCalled();
    });

    it('returns 401 problem+json when Authorization header is missing', async () => {
      const res = await app.request('http://localhost/v1/api/posts', {}, TEST_ENV);
      await expectProblem(res, 401, 'UNAUTHORIZED');
    });

    it('returns 401 problem+json when token is invalid or not found', async () => {
      setupBaseSupabase({ scopes: ['read'] }, (table) => {
        if (table === 'workspace_agent_tokens') {
          return createBuilder({ data: null, error: null });
        }
        return null;
      });
      const res = await app.request(
        'http://localhost/v1/api/posts',
        { headers: apiHeaders() },
        TEST_ENV
      );
      await expectProblem(res, 401, 'UNAUTHORIZED');
    });

    it('returns 403 problem+json when token lacks publish scope for publishNow: true', async () => {
      setupBaseSupabase({ scopes: ['read', 'draft', 'schedule'] });
      const res = await app.request(
        'http://localhost/v1/api/posts',
        {
          method: 'POST',
          headers: apiHeaders(),
          body: JSON.stringify({
            caption: 'Publish now without scope',
            targetAccountIds: [ACCOUNT_ID],
            publishNow: true,
          }),
        },
        TEST_ENV
      );
      await expectProblem(res, 403, 'FORBIDDEN');
    });

    it('returns 403 problem+json when token lacks publish scope for POST /v1/api/posts/:id/publish', async () => {
      setupBaseSupabase({ scopes: ['read', 'schedule'] });
      const res = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}/publish`,
        {
          method: 'POST',
          headers: apiHeaders(),
        },
        TEST_ENV
      );
      await expectProblem(res, 403, 'FORBIDDEN');
    });

    it('returns 403 problem+json when token lacks publish scope for POST /v1/api/analytics/sync', async () => {
      setupBaseSupabase({ scopes: ['read', 'schedule'] });
      const res = await app.request(
        'http://localhost/v1/api/analytics/sync',
        {
          method: 'POST',
          headers: apiHeaders(),
        },
        TEST_ENV
      );
      await expectProblem(res, 403, 'FORBIDDEN');
    });

    it('returns 403 problem+json when token lacks draft scope for draft post', async () => {
      setupBaseSupabase({ scopes: ['read', 'schedule'] });
      const res = await app.request(
        'http://localhost/v1/api/posts',
        {
          method: 'POST',
          headers: apiHeaders(),
          body: JSON.stringify({
            caption: 'Draft post',
            targetAccountIds: [ACCOUNT_ID],
          }),
        },
        TEST_ENV
      );
      await expectProblem(res, 403, 'FORBIDDEN');
    });

    it('returns 403 problem+json when token lacks schedule scope for scheduled post', async () => {
      setupBaseSupabase({ scopes: ['read', 'draft'] });
      const res = await app.request(
        'http://localhost/v1/api/posts',
        {
          method: 'POST',
          headers: apiHeaders(),
          body: JSON.stringify({
            caption: 'Scheduled post',
            scheduledAt: '2026-12-20T10:00:00.000Z',
            targetAccountIds: [ACCOUNT_ID],
          }),
        },
        TEST_ENV
      );
      await expectProblem(res, 403, 'FORBIDDEN');
    });
  });

  describe('Posts endpoints', () => {
    it('GET /v1/api/posts returns paginated envelope with nextCursor', async () => {
      setupBaseSupabase({ scopes: ['read'] }, (table) => {
        if (table === 'posts') {
          return createBuilder({
            data: [
              { id: POST_ID, caption: 'First', scheduled_at: '2026-12-20T10:00:00.000Z', status: 'scheduled' },
              { id: POST_ID_2, caption: 'Second', scheduled_at: '2026-12-19T10:00:00.000Z', status: 'scheduled' },
            ],
            error: null,
          });
        }
        return null;
      });

      const res = await app.request(
        'http://localhost/v1/api/posts?limit=1',
        { headers: apiHeaders() },
        TEST_ENV
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        data: Array<{ id: string }>;
        pagination: { limit: number; nextCursor: string | null; hasMore: boolean };
      };
      expect(body.data).toHaveLength(1);
      expect(body.data[0]?.id).toBe(POST_ID);
      expect(body.pagination.limit).toBe(1);
      expect(body.pagination.hasMore).toBe(true);
      expect(typeof body.pagination.nextCursor).toBe('string');
    });

    it('GET /v1/api/posts with from/to date range is keyset-paginated and supports cursor', async () => {
      let orCalls: string[] = [];
      let pageCall = 0;

      setupBaseSupabase({ scopes: ['read'] }, (table) => {
        if (table === 'posts') {
          pageCall += 1;
          const rows =
            pageCall === 1
              ? [
                  { id: POST_ID, caption: 'Range 1', scheduled_at: '2026-12-10T10:00:00.000Z', status: 'scheduled' },
                  { id: POST_ID_2, caption: 'Range 2', scheduled_at: '2026-12-11T10:00:00.000Z', status: 'scheduled' },
                ]
              : [
                  { id: POST_ID_2, caption: 'Range 2', scheduled_at: '2026-12-11T10:00:00.000Z', status: 'scheduled' },
                ];
          const b = createBuilder({ data: rows, error: null });
          b.or = mock((expr: string) => {
            orCalls.push(expr);
            return b;
          });
          return b;
        }
        return null;
      });

      const res1 = await app.request(
        'http://localhost/v1/api/posts?from=2026-12-01T00:00:00.000Z&to=2026-12-31T00:00:00.000Z&limit=1',
        { headers: apiHeaders() },
        TEST_ENV
      );

      expect(res1.status).toBe(200);
      const body1 = (await res1.json()) as {
        data: Array<{ id: string }>;
        pagination: { limit: number; nextCursor: string | null; hasMore: boolean };
      };
      expect(body1.data).toHaveLength(1);
      expect(body1.data[0]?.id).toBe(POST_ID);
      expect(body1.pagination.hasMore).toBe(true);
      expect(typeof body1.pagination.nextCursor).toBe('string');

      const res2 = await app.request(
        `http://localhost/v1/api/posts?from=2026-12-01T00:00:00.000Z&to=2026-12-31T00:00:00.000Z&limit=1&cursor=${encodeURIComponent(body1.pagination.nextCursor!)}`,
        { headers: apiHeaders() },
        TEST_ENV
      );

      expect(res2.status).toBe(200);
      const body2 = (await res2.json()) as {
        data: Array<{ id: string }>;
        pagination: { limit: number; nextCursor: string | null; hasMore: boolean };
      };
      expect(body2.data).toHaveLength(1);
      expect(body2.data[0]?.id).toBe(POST_ID_2);
      expect(body2.pagination.hasMore).toBe(false);
      expect(body2.pagination.nextCursor).toBeNull();
      expect(orCalls).toHaveLength(1);
      expect(orCalls[0]).toContain('scheduled_at.gt.2026-12-10T10:00:00.000Z');
      expect(orCalls[0]).toContain(`id.gt.${POST_ID}`);
    });

    it('GET /v1/api/posts/not-a-uuid and /v1/api/media/not-a-uuid return 400 problem+json', async () => {
      setupBaseSupabase({ scopes: ['read'] });

      const postRes = await app.request(
        'http://localhost/v1/api/posts/not-a-uuid',
        { headers: apiHeaders() },
        TEST_ENV
      );
      await expectProblem(postRes, 400, 'VALIDATION_ERROR');

      const mediaRes = await app.request(
        'http://localhost/v1/api/media/not-a-uuid',
        { headers: apiHeaders() },
        TEST_ENV
      );
      await expectProblem(mediaRes, 400, 'VALIDATION_ERROR');
    });

    it('GET /v1/api/posts/:id returns 404 problem+json for cross-workspace or missing post', async () => {
      setupBaseSupabase({ scopes: ['read'] }, (table) => {
        if (table === 'posts') {
          return createBuilder({ data: null, error: null });
        }
        return null;
      });

      const res = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}`,
        { headers: apiHeaders() },
        TEST_ENV
      );
      await expectProblem(res, 404, 'NOT_FOUND');
    });

    it('POST /v1/api/posts without scheduledAt creates real status=draft post (scheduled_at: null, 0 targets allowed)', async () => {
      let insertedPost: Record<string, unknown> | null = null;
      setupBaseSupabase({ scopes: ['draft'], role: 'member' }, (table) => {
        if (table === 'posts') {
          const b = createBuilder({
            data: {
              id: POST_ID,
              user_id: USER_ID,
              caption: 'Real draft',
              media_asset_ids: [],
              scheduled_at: null,
              status: 'draft',
              platform_options: {},
              submitted_by: null,
              submitted_at: null,
              reviewed_by: null,
              reviewed_at: null,
              rejection_reason: null,
            },
            error: null,
          });
          b.insert = mock((val: Record<string, unknown>) => {
            insertedPost = val;
            return b;
          });
          return b;
        }
        return null;
      });

      const res = await app.request(
        'http://localhost/v1/api/posts',
        {
          method: 'POST',
          headers: apiHeaders(),
          body: JSON.stringify({
            caption: 'Real draft',
          }),
        },
        TEST_ENV
      );

      expect(res.status).toBe(201);
      const body = (await res.json()) as {
        post: { id: string; status: string; scheduled_at: string | null };
        targets: unknown[];
        dispatch: string;
      };
      expect(body.post.id).toBe(POST_ID);
      expect(body.post.status).toBe('draft');
      expect(body.post.scheduled_at).toBeNull();
      expect(body.targets).toEqual([]);
      expect(body.dispatch).toBe('draft');
      expect(insertedPost).not.toBeNull();
      expect((insertedPost as any).status).toBe('draft');
      expect((insertedPost as any).scheduled_at).toBeNull();
    });

    it('POST /v1/api/posts with status: "draft" allows media-only draft and rejects conflicting publishNow', async () => {
      setupBaseSupabase({ scopes: ['draft'], role: 'member' }, (table) => {
        if (table === 'media_assets') {
          return createBuilder({
            data: { id: MEDIA_ID, status: 'pending' },
            error: null,
          });
        }
        if (table === 'posts') {
          return createBuilder({
            data: {
              id: POST_ID,
              user_id: USER_ID,
              caption: '',
              media_asset_ids: [MEDIA_ID],
              scheduled_at: null,
              status: 'draft',
            },
            error: null,
          });
        }
        return null;
      });

      const okRes = await app.request(
        'http://localhost/v1/api/posts',
        {
          method: 'POST',
          headers: apiHeaders(),
          body: JSON.stringify({
            status: 'draft',
            mediaAssetIds: [MEDIA_ID],
          }),
        },
        TEST_ENV
      );
      expect(okRes.status).toBe(201);
      const okBody = (await okRes.json()) as { post: { status: string }; dispatch: string };
      expect(okBody.post.status).toBe('draft');
      expect(okBody.dispatch).toBe('draft');

      const conflictRes = await app.request(
        'http://localhost/v1/api/posts',
        {
          method: 'POST',
          headers: apiHeaders(),
          body: JSON.stringify({
            caption: 'Conflict',
            status: 'draft',
            publishNow: true,
          }),
        },
        TEST_ENV
      );
      await expectProblem(conflictRes, 400, 'VALIDATION_ERROR');
    });

    it('POST /v1/api/posts with status: "pending_approval" creates and submits draft for member', async () => {
      setupBaseSupabase({ scopes: ['draft'], role: 'member' }, (table, callIdx) => {
        if (table === 'social_accounts') {
          return createBuilder({
            data: [{ id: ACCOUNT_ID, platform: 'facebook', status: 'connected' }],
            error: null,
          });
        }
        if (table === 'posts') {
          if (callIdx === 1) {
            return createBuilder({
              data: {
                id: POST_ID,
                user_id: USER_ID,
                caption: 'For approval',
                media_asset_ids: [],
                scheduled_at: null,
                status: 'draft',
                platform_options: {},
              },
              error: null,
            });
          }
          if (callIdx === 2) {
            return createBuilder({
              data: {
                id: POST_ID,
                user_id: USER_ID,
                caption: 'For approval',
                media_asset_ids: [],
                scheduled_at: null,
                status: 'draft',
                platform_options: {},
              },
              error: null,
            });
          }
          return createBuilder({
            data: {
              id: POST_ID,
              user_id: USER_ID,
              caption: 'For approval',
              media_asset_ids: [],
              scheduled_at: null,
              status: 'pending_approval',
              submitted_by: USER_ID,
            },
            error: null,
          });
        }
        if (table === 'post_targets') {
          return createBuilder({
            data: [
              {
                id: TARGET_ID,
                post_id: POST_ID,
                social_account_id: ACCOUNT_ID,
                platform: 'facebook',
                status: 'pending',
                platform_options: {},
              },
            ],
            error: null,
          });
        }
        return null;
      });

      const res = await app.request(
        'http://localhost/v1/api/posts',
        {
          method: 'POST',
          headers: apiHeaders(),
          body: JSON.stringify({
            caption: 'For approval',
            targetAccountIds: [ACCOUNT_ID],
            status: 'pending_approval',
          }),
        },
        TEST_ENV
      );
      expect(res.status).toBe(201);
      const body = (await res.json()) as {
        post: { status: string; submitted_by: string };
        targets: unknown[];
        dispatch: string;
      };
      expect(body.post.status).toBe('pending_approval');
      expect(body.post.submitted_by).toBe(USER_ID);
      expect(body.targets).toHaveLength(1);
      expect(body.dispatch).toBe('pending_approval');
    });

    it('POST /v1/api/posts with scheduledAt or publishNow returns 403 problem+json for member even with schedule/publish scopes', async () => {
      setupBaseSupabase({ scopes: ['read', 'draft', 'schedule', 'publish'], role: 'member' });

      const schedRes = await app.request(
        'http://localhost/v1/api/posts',
        {
          method: 'POST',
          headers: apiHeaders(),
          body: JSON.stringify({
            caption: 'Member schedule attempt',
            scheduledAt: '2026-12-20T10:00:00.000Z',
            targetAccountIds: [ACCOUNT_ID],
          }),
        },
        TEST_ENV
      );
      await expectProblem(schedRes, 403, 'FORBIDDEN');

      const pubRes = await app.request(
        'http://localhost/v1/api/posts',
        {
          method: 'POST',
          headers: apiHeaders(),
          body: JSON.stringify({
            caption: 'Member publish attempt',
            targetAccountIds: [ACCOUNT_ID],
            publishNow: true,
          }),
        },
        TEST_ENV
      );
      await expectProblem(pubRes, 403, 'FORBIDDEN');
    });

    it('POST /v1/api/posts with publishNow: true ignores scheduledAt, uses now(), and dispatches publisher', async () => {
      let insertedPost: Record<string, unknown> | null = null;
      setupBaseSupabase({ scopes: ['publish'] }, (table) => {
        if (table === 'social_accounts') {
          return createBuilder({
            data: [{ id: ACCOUNT_ID, platform: 'facebook', status: 'connected' }],
            error: null,
          });
        }
        if (table === 'posts') {
          const b = createBuilder({
            data: {
              id: POST_ID,
              user_id: USER_ID,
              caption: 'Now',
              media_asset_ids: [],
              scheduled_at: new Date().toISOString(),
              status: 'scheduled',
            },
            error: null,
          });
          b.insert = mock((val: Record<string, unknown>) => {
            insertedPost = val;
            return b;
          });
          return b;
        }
        if (table === 'post_targets') {
          return createBuilder({
            data: [{ id: TARGET_ID, post_id: POST_ID, social_account_id: ACCOUNT_ID, platform: 'facebook', status: 'pending' }],
            error: null,
          });
        }
        return null;
      });

      const { ctx, waitUntil } = fakeExecutionCtx();
      const res = await app.request(
        'http://localhost/v1/api/posts',
        {
          method: 'POST',
          headers: apiHeaders(),
          body: JSON.stringify({
            caption: 'Now',
            scheduledAt: '2029-01-01T00:00:00.000Z',
            targetAccountIds: [ACCOUNT_ID],
            publishNow: true,
          }),
        },
        TEST_ENV,
        ctx
      );

      expect(res.status).toBe(201);
      const body = (await res.json()) as { post: { id: string }; dispatch: string };
      expect(body.dispatch).toBe('immediate');
      expect(waitUntil).toHaveBeenCalledTimes(2);
      const scheduledMs = new Date((insertedPost as any).scheduled_at).getTime();
      expect(scheduledMs).toBeLessThan(Date.now() + 60_000);
    });

    it('PATCH /v1/api/posts/:id updates caption/scheduledAt and returns 200', async () => {
      setupBaseSupabase({ scopes: ['schedule'] }, (table, callIdx) => {
        if (table === 'posts') {
          if (callIdx === 1) {
            return createBuilder({
              data: { id: POST_ID, status: 'scheduled', scheduled_at: '2026-12-20T10:00:00.000Z' },
              error: null,
            });
          }
          return createBuilder({
            data: {
              id: POST_ID,
              caption: 'Updated caption',
              scheduled_at: '2026-12-21T10:00:00.000Z',
              status: 'scheduled',
              updated_at: '2026-12-07T00:00:00.000Z',
            },
            error: null,
          });
        }
        return null;
      });

      const res = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}`,
        {
          method: 'PATCH',
          headers: apiHeaders(),
          body: JSON.stringify({ caption: 'Updated caption', scheduledAt: '2026-12-21T10:00:00.000Z' }),
        },
        TEST_ENV
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as { post: { caption: string } };
      expect(body.post.caption).toBe('Updated caption');
    });

    it('POST /v1/api/posts/:id/publish returns 202 { post, dispatch }', async () => {
      setupBaseSupabase({ scopes: ['publish'] }, (table, callIdx) => {
        if (table === 'post_targets') {
          return createBuilder({ data: [{ id: TARGET_ID, platform: 'facebook' }], error: null });
        }
        if (table === 'posts') {
          if (callIdx === 1) {
            return createBuilder({ data: { id: POST_ID, status: 'scheduled' }, error: null });
          }
          return createBuilder({
            data: {
              id: POST_ID,
              caption: 'Now',
              scheduled_at: '2026-12-07T00:00:00.000Z',
              status: 'scheduled',
              updated_at: '2026-12-07T00:00:00.000Z',
            },
            error: null,
          });
        }
        return null;
      });

      const { ctx } = fakeExecutionCtx();
      const res = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}/publish`,
        {
          method: 'POST',
          headers: apiHeaders(),
        },
        TEST_ENV,
        ctx
      );

      expect(res.status).toBe(202);
      const body = (await res.json()) as { post: { id: string }; dispatch: string };
      expect(body.post.id).toBe(POST_ID);
      expect(body.dispatch).toBe('immediate');
    });

    it('POST /v1/api/posts/:id/publish cannot dispatch a disabled target', async () => {
      setupBaseSupabase({ scopes: ['publish'] }, (table) => {
        if (table === 'posts') return createBuilder({ data: { id: POST_ID, status: 'scheduled' }, error: null });
        if (table === 'post_targets') return createBuilder({ data: [{ id: TARGET_ID, platform: 'pinterest' }], error: null });
        return null;
      });
      const res = await app.request(`http://localhost/v1/api/posts/${POST_ID}/publish`, {
        method: 'POST', headers: apiHeaders(),
      }, TEST_ENV);
      await expectProblem(res, 409, 'PLATFORM_UNAVAILABLE');
      expect(mockRunPublisher).not.toHaveBeenCalled();
    });

    it('DELETE /v1/api/posts/:id cancels post and returns 200 { id, status: "cancelled" }', async () => {
      setupBaseSupabase({ scopes: ['schedule'] }, (table, callIdx) => {
        if (table === 'posts') {
          if (callIdx === 1) {
            return createBuilder({ data: { id: POST_ID, status: 'scheduled', finalized_at: null }, error: null });
          }
          return createBuilder({ data: null, error: null });
        }
        if (table === 'post_targets') {
          return createBuilder({ data: [{ id: TARGET_ID, status: 'pending' }], error: null });
        }
        return null;
      });

      const res = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}`,
        {
          method: 'DELETE',
          headers: apiHeaders(),
        },
        TEST_ENV
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as { id: string; status: string };
      expect(body).toEqual({ id: POST_ID, status: 'cancelled' });
    });

    it('PATCH /v1/api/posts/:id allows member with draft scope to edit own draft, blocks other user or scheduled/pending_approval', async () => {
      const OTHER_USER_ID = '99999999-9999-4999-8999-999999999999';

      // Member edits own draft with draft scope only
      setupBaseSupabase({ scopes: ['draft'], role: 'member' }, (table, callIdx) => {
        if (table === 'posts') {
          if (callIdx === 1) {
            return createBuilder({
              data: {
                id: POST_ID,
                user_id: USER_ID,
                status: 'draft',
                scheduled_at: null,
                caption: 'Old draft',
                media_asset_ids: [],
                platform_options: {},
              },
              error: null,
            });
          }
          return createBuilder({
            data: {
              id: POST_ID,
              user_id: USER_ID,
              caption: 'Updated draft',
              scheduled_at: null,
              status: 'draft',
              updated_at: '2026-12-07T00:00:00.000Z',
            },
            error: null,
          });
        }
        if (table === 'post_targets') {
          return createBuilder({ data: [], error: null });
        }
        return null;
      });

      const ownRes = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}`,
        {
          method: 'PATCH',
          headers: apiHeaders(),
          body: JSON.stringify({ caption: 'Updated draft' }),
        },
        TEST_ENV
      );
      expect(ownRes.status).toBe(200);
      expect(((await ownRes.json()) as { post: { caption: string } }).post.caption).toBe('Updated draft');

      // Member cannot edit another user's draft
      setupBaseSupabase({ scopes: ['draft'], role: 'member' }, (table) => {
        if (table === 'posts') {
          return createBuilder({
            data: {
              id: POST_ID,
              user_id: OTHER_USER_ID,
              status: 'draft',
              scheduled_at: null,
              caption: 'Other draft',
              media_asset_ids: [],
              platform_options: {},
            },
            error: null,
          });
        }
        return null;
      });

      const otherRes = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}`,
        {
          method: 'PATCH',
          headers: apiHeaders(),
          body: JSON.stringify({ caption: 'Tamper' }),
        },
        TEST_ENV
      );
      await expectProblem(otherRes, 403, 'FORBIDDEN');

      // Token with schedule scope only cannot edit a draft
      setupBaseSupabase({ scopes: ['schedule'], role: 'owner' }, (table) => {
        if (table === 'posts') {
          return createBuilder({
            data: {
              id: POST_ID,
              user_id: USER_ID,
              status: 'draft',
              scheduled_at: null,
              caption: 'Draft',
              media_asset_ids: [],
              platform_options: {},
            },
            error: null,
          });
        }
        return null;
      });

      const schedOnlyDraftRes = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}`,
        {
          method: 'PATCH',
          headers: apiHeaders(),
          body: JSON.stringify({ caption: 'Nope' }),
        },
        TEST_ENV
      );
      await expectProblem(schedOnlyDraftRes, 403, 'FORBIDDEN');

      // Member even with schedule scope cannot edit scheduled or pending_approval post
      setupBaseSupabase({ scopes: ['draft', 'schedule'], role: 'member' }, (table) => {
        if (table === 'posts') {
          return createBuilder({
            data: {
              id: POST_ID,
              user_id: USER_ID,
              status: 'pending_approval',
              scheduled_at: null,
              caption: 'Pending',
              media_asset_ids: [],
              platform_options: {},
            },
            error: null,
          });
        }
        return null;
      });

      const memberPendingRes = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}`,
        {
          method: 'PATCH',
          headers: apiHeaders(),
          body: JSON.stringify({ caption: 'Edit pending' }),
        },
        TEST_ENV
      );
      await expectProblem(memberPendingRes, 403, 'FORBIDDEN');
    });

    it('DELETE /v1/api/posts/:id allows draft scope for own draft ({ id, status: "deleted" }) and blocks member on scheduled', async () => {
      setupBaseSupabase({ scopes: ['draft'], role: 'member' }, (table, callIdx) => {
        if (table === 'posts') {
          if (callIdx === 1) {
            return createBuilder({
              data: { id: POST_ID, user_id: USER_ID, status: 'draft', finalized_at: null, media_asset_ids: [] },
              error: null,
            });
          }
          return createBuilder({ data: { id: POST_ID }, error: null });
        }
        return null;
      });

      const delDraftRes = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}`,
        { method: 'DELETE', headers: apiHeaders() },
        TEST_ENV
      );
      expect(delDraftRes.status).toBe(200);
      expect(await delDraftRes.json()).toEqual({ id: POST_ID, status: 'deleted' });

      // Member even with schedule scope cannot cancel scheduled post
      setupBaseSupabase({ scopes: ['draft', 'schedule'], role: 'member' }, (table) => {
        if (table === 'posts') {
          return createBuilder({
            data: { id: POST_ID, user_id: USER_ID, status: 'scheduled', finalized_at: null, media_asset_ids: [] },
            error: null,
          });
        }
        return null;
      });

      const memberCancelRes = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}`,
        { method: 'DELETE', headers: apiHeaders() },
        TEST_ENV
      );
      await expectProblem(memberCancelRes, 403, 'FORBIDDEN');

      // Member cannot delete another member's draft -> 403
      const OTHER_USER_ID = '99999999-9999-4999-8999-999999999999';
      setupBaseSupabase({ scopes: ['draft'], role: 'member' }, (table) => {
        if (table === 'posts') {
          return createBuilder({
            data: { id: POST_ID, user_id: OTHER_USER_ID, status: 'draft', finalized_at: null, media_asset_ids: [] },
            error: null,
          });
        }
        return null;
      });

      const memberOtherDraftRes = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}`,
        { method: 'DELETE', headers: apiHeaders() },
        TEST_ENV
      );
      await expectProblem(memberOtherDraftRes, 403, 'FORBIDDEN');
    });

    it('POST /v1/api/posts/:id/publish returns 403 problem+json for member even with publish scope', async () => {
      setupBaseSupabase({ scopes: ['publish'], role: 'member' });
      const res = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}/publish`,
        { method: 'POST', headers: apiHeaders() },
        TEST_ENV
      );
      await expectProblem(res, 403, 'FORBIDDEN');
    });

    it('POST /v1/api/posts/:id/submit enforces draft scope, ownership, and transitions draft -> pending_approval', async () => {
      const OTHER_USER_ID = '99999999-9999-4999-8999-999999999999';

      // Missing draft scope -> 403
      setupBaseSupabase({ scopes: ['read', 'schedule'], role: 'owner' });
      const noScopeRes = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}/submit`,
        { method: 'POST', headers: apiHeaders() },
        TEST_ENV
      );
      await expectProblem(noScopeRes, 403, 'FORBIDDEN');

      // Member cannot submit another user's draft -> 403
      setupBaseSupabase({ scopes: ['draft'], role: 'member' }, (table) => {
        if (table === 'posts') {
          return createBuilder({
            data: {
              id: POST_ID,
              user_id: OTHER_USER_ID,
              status: 'draft',
              caption: 'Other',
              scheduled_at: null,
              media_asset_ids: [],
              platform_options: {},
            },
            error: null,
          });
        }
        return null;
      });
      const otherRes = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}/submit`,
        { method: 'POST', headers: apiHeaders() },
        TEST_ENV
      );
      await expectProblem(otherRes, 403, 'FORBIDDEN');

      // Member submits own complete draft -> 200
      setupBaseSupabase({ scopes: ['draft'], role: 'member' }, (table, callIdx) => {
        if (table === 'posts') {
          if (callIdx === 1) {
            return createBuilder({
              data: {
                id: POST_ID,
                user_id: USER_ID,
                status: 'draft',
                caption: 'Ready draft',
                scheduled_at: null,
                media_asset_ids: [],
                platform_options: {},
              },
              error: null,
            });
          }
          return createBuilder({
            data: {
              id: POST_ID,
              user_id: USER_ID,
              status: 'pending_approval',
              caption: 'Ready draft',
              submitted_by: USER_ID,
              rejection_reason: null,
            },
            error: null,
          });
        }
        if (table === 'post_targets') {
          return createBuilder({
            data: [
              {
                id: TARGET_ID,
                social_account_id: ACCOUNT_ID,
                platform: 'facebook',
                platform_options: {},
              },
            ],
            error: null,
          });
        }
        if (table === 'social_accounts') {
          return createBuilder({
            data: [{ id: ACCOUNT_ID, platform: 'facebook', status: 'connected' }],
            error: null,
          });
        }
        return null;
      });

      const okRes = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}/submit`,
        { method: 'POST', headers: apiHeaders() },
        TEST_ENV
      );
      expect(okRes.status).toBe(200);
      const okBody = (await okRes.json()) as { post: { status: string; submitted_by: string } };
      expect(okBody.post.status).toBe('pending_approval');
      expect(okBody.post.submitted_by).toBe(USER_ID);
    });

    it('POST /v1/api/posts/:id/withdraw enforces draft scope, ownership, and transitions pending_approval -> draft', async () => {
      const OTHER_USER_ID = '99999999-9999-4999-8999-999999999999';

      // Missing draft scope -> 403
      setupBaseSupabase({ scopes: ['read', 'schedule'], role: 'owner' });
      const noScopeRes = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}/withdraw`,
        { method: 'POST', headers: apiHeaders() },
        TEST_ENV
      );
      await expectProblem(noScopeRes, 403, 'FORBIDDEN');

      // Member cannot withdraw another user's pending_approval -> 403
      setupBaseSupabase({ scopes: ['draft'], role: 'member' }, (table) => {
        if (table === 'posts') {
          return createBuilder({
            data: { id: POST_ID, user_id: OTHER_USER_ID, status: 'pending_approval' },
            error: null,
          });
        }
        return null;
      });
      const otherRes = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}/withdraw`,
        { method: 'POST', headers: apiHeaders() },
        TEST_ENV
      );
      await expectProblem(otherRes, 403, 'FORBIDDEN');

      // Member withdraws own post -> 200
      setupBaseSupabase({ scopes: ['draft'], role: 'member' }, (table, callIdx) => {
        if (table === 'posts') {
          if (callIdx === 1) {
            return createBuilder({
              data: { id: POST_ID, user_id: USER_ID, status: 'pending_approval' },
              error: null,
            });
          }
          return createBuilder({
            data: { id: POST_ID, user_id: USER_ID, status: 'draft', submitted_by: null },
            error: null,
          });
        }
        return null;
      });
      const okRes = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}/withdraw`,
        { method: 'POST', headers: apiHeaders() },
        TEST_ENV
      );
      expect(okRes.status).toBe(200);
      expect(((await okRes.json()) as { post: { status: string } }).post.status).toBe('draft');
    });

    it('POST /v1/api/posts/:id/approve enforces schedule|publish scope + owner/admin role and supports publishNow', async () => {
      // Missing schedule/publish scope -> 403
      setupBaseSupabase({ scopes: ['read', 'draft'], role: 'owner' });
      const noScopeRes = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}/approve`,
        { method: 'POST', headers: apiHeaders(), body: JSON.stringify({ publishNow: true }) },
        TEST_ENV
      );
      await expectProblem(noScopeRes, 403, 'FORBIDDEN');

      // Member with schedule & publish scopes -> 403
      setupBaseSupabase({ scopes: ['read', 'draft', 'schedule', 'publish'], role: 'member' });
      const memberRes = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}/approve`,
        { method: 'POST', headers: apiHeaders(), body: JSON.stringify({ publishNow: true }) },
        TEST_ENV
      );
      await expectProblem(memberRes, 403, 'FORBIDDEN');

      // Admin with publish scope approves with publishNow: true -> 200
      setupBaseSupabase({ scopes: ['publish'], role: 'admin' }, (table, callIdx) => {
        if (table === 'posts') {
          if (callIdx === 1) {
            return createBuilder({
              data: {
                id: POST_ID,
                user_id: USER_ID,
                status: 'pending_approval',
                caption: 'Approve me',
                scheduled_at: null,
                media_asset_ids: [],
                platform_options: {},
              },
              error: null,
            });
          }
          return createBuilder({
            data: {
              id: POST_ID,
              user_id: USER_ID,
              status: 'scheduled',
              caption: 'Approve me',
              reviewed_by: USER_ID,
            },
            error: null,
          });
        }
        if (table === 'post_targets') {
          return createBuilder({
            data: [
              {
                id: TARGET_ID,
                social_account_id: ACCOUNT_ID,
                platform: 'facebook',
                platform_options: {},
              },
            ],
            error: null,
          });
        }
        if (table === 'social_accounts') {
          return createBuilder({
            data: [{ id: ACCOUNT_ID, platform: 'facebook', status: 'connected' }],
            error: null,
          });
        }
        return null;
      });

      const { ctx } = fakeExecutionCtx();
      const okRes = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}/approve`,
        { method: 'POST', headers: apiHeaders(), body: JSON.stringify({ publishNow: true }) },
        TEST_ENV,
        ctx
      );
      expect(okRes.status).toBe(200);
      const okBody = (await okRes.json()) as { post: { status: string }; dispatch: string };
      expect(okBody.post.status).toBe('scheduled');
      expect(okBody.dispatch).toBe('immediate');
    });

    it('POST /v1/api/posts/:id/approve rejects publishNow without publish scope (403) and missing/past scheduledAt (400)', async () => {
      // schedule scope without publish scope cannot approve with publishNow: true -> 403
      setupBaseSupabase({ scopes: ['schedule'], role: 'owner' });
      const noPublishScopeRes = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}/approve`,
        { method: 'POST', headers: apiHeaders(), body: JSON.stringify({ publishNow: true }) },
        TEST_ENV
      );
      await expectProblem(noPublishScopeRes, 403, 'FORBIDDEN');

      // Missing scheduledAt on post with scheduled_at: null and no publishNow -> 400
      setupBaseSupabase({ scopes: ['schedule'], role: 'owner' }, (table) => {
        if (table === 'posts') {
          return createBuilder({
            data: {
              id: POST_ID,
              user_id: USER_ID,
              status: 'pending_approval',
              caption: 'Needs schedule',
              scheduled_at: null,
              media_asset_ids: [],
              platform_options: {},
            },
            error: null,
          });
        }
        return null;
      });
      const missingScheduleRes = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}/approve`,
        { method: 'POST', headers: apiHeaders(), body: JSON.stringify({}) },
        TEST_ENV
      );
      await expectProblem(missingScheduleRes, 400, 'VALIDATION_ERROR');

      // Stale/past scheduledAt -> 400
      setupBaseSupabase({ scopes: ['schedule'], role: 'owner' }, (table) => {
        if (table === 'posts') {
          return createBuilder({
            data: {
              id: POST_ID,
              user_id: USER_ID,
              status: 'pending_approval',
              caption: 'Stale schedule',
              scheduled_at: null,
              media_asset_ids: [],
              platform_options: {},
            },
            error: null,
          });
        }
        return null;
      });
      const pastScheduleRes = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}/approve`,
        {
          method: 'POST',
          headers: apiHeaders(),
          body: JSON.stringify({ scheduledAt: '2020-01-01T00:00:00Z' }),
        },
        TEST_ENV
      );
      await expectProblem(pastScheduleRes, 400, 'VALIDATION_ERROR');
    });

    it('POST /v1/api/posts/:id/reject enforces schedule scope + owner/admin role and records rejection_reason', async () => {
      // Missing schedule scope (only publish/draft) -> 403
      setupBaseSupabase({ scopes: ['read', 'draft', 'publish'], role: 'owner' });
      const noScopeRes = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}/reject`,
        { method: 'POST', headers: apiHeaders(), body: JSON.stringify({ reason: 'Fix typo' }) },
        TEST_ENV
      );
      await expectProblem(noScopeRes, 403, 'FORBIDDEN');

      // Member with schedule scope -> 403
      setupBaseSupabase({ scopes: ['schedule'], role: 'member' });
      const memberRes = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}/reject`,
        { method: 'POST', headers: apiHeaders(), body: JSON.stringify({ reason: 'Fix typo' }) },
        TEST_ENV
      );
      await expectProblem(memberRes, 403, 'FORBIDDEN');

      // Owner with schedule scope rejects -> 200
      setupBaseSupabase({ scopes: ['schedule'], role: 'owner' }, (table, callIdx) => {
        if (table === 'posts') {
          if (callIdx === 1) {
            return createBuilder({ data: { id: POST_ID, status: 'pending_approval' }, error: null });
          }
          return createBuilder({
            data: {
              id: POST_ID,
              status: 'draft',
              rejection_reason: 'Fix typo',
              reviewed_by: USER_ID,
            },
            error: null,
          });
        }
        return null;
      });
      const okRes = await app.request(
        `http://localhost/v1/api/posts/${POST_ID}/reject`,
        { method: 'POST', headers: apiHeaders(), body: JSON.stringify({ reason: 'Fix typo' }) },
        TEST_ENV
      );
      expect(okRes.status).toBe(200);
      const okBody = (await okRes.json()) as { post: { status: string; rejection_reason: string } };
      expect(okBody.post.status).toBe('draft');
      expect(okBody.post.rejection_reason).toBe('Fix typo');
    });
  });

  describe('Media endpoints', () => {
    it('GET /v1/api/media returns paginated media list with previewUrl', async () => {
      setupBaseSupabase({ scopes: ['read'] }, (table) => {
        if (table === 'media_assets') {
          return createBuilder({
            data: [
              {
                id: MEDIA_ID,
                user_id: USER_ID,
                object_key: 'uploads/1/a.jpg',
                content_type: 'image/jpeg',
                size_bytes: 1024,
                status: 'pending',
                attached_post_id: null,
                created_at: '2026-12-07T00:00:00.000Z',
              },
            ],
            error: null,
          });
        }
        return null;
      });

      const res = await app.request(
        'http://localhost/v1/api/media?limit=10',
        { headers: apiHeaders() },
        TEST_ENV
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        data: Array<{ id: string; previewUrl: string }>;
        pagination: { limit: number; hasMore: boolean };
      };
      expect(body.data).toHaveLength(1);
      expect(body.data[0]?.previewUrl).toContain('uploads/1/a.jpg');
      expect(body.pagination.limit).toBe(10);
      expect(body.pagination.hasMore).toBe(false);
    });

    it('GET /v1/api/media/:id returns 404 problem+json when missing', async () => {
      setupBaseSupabase({ scopes: ['read'] }, (table) => {
        if (table === 'media_assets') {
          return createBuilder({ data: null, error: null });
        }
        return null;
      });

      const res = await app.request(
        `http://localhost/v1/api/media/${MEDIA_ID}`,
        { headers: apiHeaders() },
        TEST_ENV
      );
      await expectProblem(res, 404, 'NOT_FOUND');
    });

    it('POST /v1/api/media/uploads returns 201 with presigned uploadUrl', async () => {
      setupBaseSupabase({ scopes: ['draft'] }, (table, callIdx) => {
        if (table === 'media_assets') {
          if (callIdx === 1) {
            return createBuilder({ count: 0, error: null });
          }
          return createBuilder({
            data: {
              id: MEDIA_ID,
              user_id: USER_ID,
              object_key: 'uploads/1/photo.jpg',
              content_type: 'image/jpeg',
              size_bytes: 2048,
              status: 'pending',
              created_at: '2026-12-07T00:00:00.000Z',
            },
            error: null,
          });
        }
        return null;
      });

      const res = await app.request(
        'http://localhost/v1/api/media/uploads',
        {
          method: 'POST',
          headers: apiHeaders(),
          body: JSON.stringify({
            filename: 'photo.jpg',
            contentType: 'image/jpeg',
            sizeBytes: 2048,
          }),
        },
        TEST_ENV
      );

      expect(res.status).toBe(201);
      const body = (await res.json()) as {
        asset: { id: string };
        uploadUrl: string;
        publicUrl: string;
        expiresIn: number;
      };
      expect(body.asset.id).toBe(MEDIA_ID);
      expect(body.uploadUrl).toContain('https://tigris.test/put/');
      expect(body.publicUrl).toContain('https://media.jadwaloka.id/');
      expect(body.expiresIn).toBe(300);
    });

    it('DELETE /v1/api/media/:id returns 200 on pending and 409 problem+json when attached', async () => {
      setupBaseSupabase({ scopes: ['draft'] }, (table) => {
        if (table === 'media_assets') {
          return createBuilder({
            data: { id: MEDIA_ID, object_key: 'uploads/1/a.jpg', status: 'attached' },
            error: null,
          });
        }
        return null;
      });

      const conflictRes = await app.request(
        `http://localhost/v1/api/media/${MEDIA_ID}`,
        { method: 'DELETE', headers: apiHeaders() },
        TEST_ENV
      );
      await expectProblem(conflictRes, 409, 'INVALID_STATE');

      setupBaseSupabase({ scopes: ['draft'] }, (table, callIdx) => {
        if (table === 'media_assets') {
          if (callIdx === 1) {
            return createBuilder({
              data: { id: MEDIA_ID, object_key: 'uploads/1/a.jpg', status: 'pending' },
              error: null,
            });
          }
          return createBuilder({
            data: { id: MEDIA_ID, object_key: 'uploads/1/a.jpg' },
            error: null,
          });
        }
        return null;
      });

      const okRes = await app.request(
        `http://localhost/v1/api/media/${MEDIA_ID}`,
        { method: 'DELETE', headers: apiHeaders() },
        TEST_ENV
      );
      expect(okRes.status).toBe(200);
      expect(await okRes.json()).toEqual({ id: MEDIA_ID, deleted: true });
    });
  });

  describe('Accounts endpoint', () => {
    it('GET /v1/api/accounts returns paginated safe fields without OAuth tokens', async () => {
      setupBaseSupabase({ scopes: ['read'] }, (table) => {
        if (table === 'social_accounts') {
          return createBuilder({
            data: [
              {
                id: ACCOUNT_ID,
                platform: 'instagram',
                platform_account_id: 'ig-123',
                account_name: 'My IG',
                avatar_url: 'https://cdn.test/a.jpg',
                status: 'connected',
                token_expires_at: '2027-01-01T00:00:00.000Z',
                created_at: '2026-12-01T00:00:00.000Z',
                updated_at: '2026-12-01T00:00:00.000Z',
                pending_group_id: null,
              },
            ],
            error: null,
          });
        }
        if (table === 'post_targets') {
          return createBuilder({ data: [], error: null });
        }
        return null;
      });

      const res = await app.request(
        'http://localhost/v1/api/accounts',
        { headers: apiHeaders() },
        TEST_ENV
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        data: Array<Record<string, unknown>>;
        pagination: { limit: number; nextCursor: string | null; hasMore: boolean };
      };
      expect(body.data).toHaveLength(1);
      expect(body.data[0]?.id).toBe(ACCOUNT_ID);
      expect(body.data[0]?.access_token_encrypted).toBeUndefined();
      expect(body.data[0]?.refresh_token_encrypted).toBeUndefined();
      expect(body.pagination.hasMore).toBe(false);
    });
  });

  describe('Analytics endpoints', () => {
    it('GET /v1/api/analytics/overview returns aggregated analytics', async () => {
      setupBaseSupabase({ scopes: ['read'] }, (table) => {
        if (table === 'post_target_analytics') {
          return createBuilder({
            data: [
              {
                post_id: POST_ID,
                post_target_id: TARGET_ID,
                platform: 'instagram',
                views: 100,
                impressions: 200,
                reach: 150,
                likes: 20,
                comments: 5,
                shares: 2,
                saves: 3,
                sync_status: 'ok',
                fetched_at: new Date().toISOString(),
                post_targets: { platform: 'instagram', published_at: new Date().toISOString() },
              },
            ],
            error: null,
          });
        }
        return null;
      });

      const res = await app.request(
        'http://localhost/v1/api/analytics/overview?range=7d',
        { headers: apiHeaders() },
        TEST_ENV
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        range: string;
        totals: { views: number; publishedPosts: number };
      };
      expect(body.range).toBe('7d');
      expect(body.totals.views).toBe(100);
      expect(body.totals.publishedPosts).toBe(1);
    });

    it('GET /v1/api/analytics/posts returns paginated analytics ordered by fetched_at DESC, post_target_id DESC', async () => {
      setupBaseSupabase({ scopes: ['read'] }, (table) => {
        if (table === 'post_target_analytics') {
          return createBuilder({
            data: [
              {
                post_id: POST_ID,
                post_target_id: TARGET_ID_2,
                fetched_at: '2026-12-07T02:00:00.000Z',
                views: 50,
              },
              {
                post_id: POST_ID,
                post_target_id: TARGET_ID,
                fetched_at: '2026-12-07T01:00:00.000Z',
                views: 25,
              },
            ],
            error: null,
          });
        }
        return null;
      });

      const res = await app.request(
        'http://localhost/v1/api/analytics/posts?limit=1',
        { headers: apiHeaders() },
        TEST_ENV
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        data: Array<{ post_target_id: string }>;
        pagination: { limit: number; nextCursor: string | null; hasMore: boolean };
      };
      expect(body.data).toHaveLength(1);
      expect(body.data[0]?.post_target_id).toBe(TARGET_ID_2);
      expect(body.pagination.hasMore).toBe(true);
      expect(typeof body.pagination.nextCursor).toBe('string');
    });

    it('POST /v1/api/analytics/sync returns 200 on success and 429 problem+json on cooldown', async () => {
      setupBaseSupabase({ scopes: ['publish'] }, (table) => {
        if (table === 'post_target_analytics') {
          return createBuilder({ data: [{ updated_at: new Date().toISOString() }], error: null });
        }
        return null;
      });

      const cooldownRes = await app.request(
        'http://localhost/v1/api/analytics/sync',
        { method: 'POST', headers: apiHeaders() },
        TEST_ENV
      );
      await expectProblem(cooldownRes, 429, 'RATE_LIMIT_EXCEEDED');

      setupBaseSupabase({ scopes: ['publish'] }, (table) => {
        if (table === 'post_target_analytics') {
          return createBuilder({ data: [], error: null });
        }
        return null;
      });

      const okRes = await app.request(
        'http://localhost/v1/api/analytics/sync',
        { method: 'POST', headers: apiHeaders() },
        TEST_ENV
      );
      expect(okRes.status).toBe(200);
      const stats = (await okRes.json()) as { targetsSynced: number };
      expect(stats.targetsSynced).toBe(2);
    });
  });

  describe('Cross-cutting: Idempotency, Rate Limit, 404/500, CORS', () => {
    it('replays cached response with Idempotent-Replayed: true', async () => {
      setupBaseSupabase({ scopes: ['draft'] });
      mockRpc.mockImplementation(async (fnName: string) => {
        if (fnName === 'increment_api_rate_limit') {
          return {
            data: [{ allowed: true, remaining: 119, reset_at: new Date(Date.now() + 60_000).toISOString() }],
            error: null,
          };
        }
        if (fnName === 'acquire_idempotency_key') {
          return {
            data: [
              {
                state: 'completed',
                response_status: 201,
                response_body: { post: { id: POST_ID }, targets: [], dispatch: 'scheduled' },
              },
            ],
            error: null,
          };
        }
        return { data: null, error: null };
      });

      const res = await app.request(
        'http://localhost/v1/api/posts',
        {
          method: 'POST',
          headers: apiHeaders({ 'Idempotency-Key': 'key-replay-1' }),
          body: JSON.stringify({ caption: 'Hi', targetAccountIds: [ACCOUNT_ID] }),
        },
        TEST_ENV
      );

      expect(res.status).toBe(201);
      expect(res.headers.get('Idempotent-Replayed')).toBe('true');
      const body = (await res.json()) as { post: { id: string } };
      expect(body.post.id).toBe(POST_ID);
    });

    it('returns 409 on in-progress Idempotency-Key and 422 on payload mismatch', async () => {
      setupBaseSupabase({ scopes: ['draft'] });
      mockRpc.mockImplementation(async (fnName: string) => {
        if (fnName === 'increment_api_rate_limit') {
          return {
            data: [{ allowed: true, remaining: 119, reset_at: new Date(Date.now() + 60_000).toISOString() }],
            error: null,
          };
        }
        if (fnName === 'acquire_idempotency_key') {
          return { data: [{ state: 'in_progress' }], error: null };
        }
        return { data: null, error: null };
      });

      const res409 = await app.request(
        'http://localhost/v1/api/posts',
        {
          method: 'POST',
          headers: apiHeaders({ 'Idempotency-Key': 'key-inflight' }),
          body: JSON.stringify({ caption: 'Hi', targetAccountIds: [ACCOUNT_ID] }),
        },
        TEST_ENV
      );
      await expectProblem(res409, 409, 'IDEMPOTENCY_CONFLICT');

      mockRpc.mockImplementation(async (fnName: string) => {
        if (fnName === 'increment_api_rate_limit') {
          return {
            data: [{ allowed: true, remaining: 118, reset_at: new Date(Date.now() + 60_000).toISOString() }],
            error: null,
          };
        }
        if (fnName === 'acquire_idempotency_key') {
          return { data: [{ state: 'mismatch' }], error: null };
        }
        return { data: null, error: null };
      });

      const res422 = await app.request(
        'http://localhost/v1/api/posts',
        {
          method: 'POST',
          headers: apiHeaders({ 'Idempotency-Key': 'key-mismatch' }),
          body: JSON.stringify({ caption: 'Different', targetAccountIds: [ACCOUNT_ID] }),
        },
        TEST_ENV
      );
      await expectProblem(res422, 422, 'IDEMPOTENCY_MISMATCH');
    });

    it('releases Idempotency-Key on 4xx validation failure so retry succeeds', async () => {
      let deletedInProgress = false;
      setupBaseSupabase({ scopes: ['draft'] }, (table) => {
        if (table === 'api_idempotency_keys') {
          const b = createBuilder({ data: null, error: null });
          b.delete = mock(() => {
            deletedInProgress = true;
            return b;
          });
          return b;
        }
        return null;
      });

      const failRes = await app.request(
        'http://localhost/v1/api/posts',
        {
          method: 'POST',
          headers: apiHeaders({ 'Idempotency-Key': 'key-retry' }),
          body: JSON.stringify({ caption: '', targetAccountIds: [] }),
        },
        TEST_ENV
      );
      await expectProblem(failRes, 400, 'VALIDATION_ERROR');
      expect(deletedInProgress).toBe(true);
    });

    it('includes X-RateLimit-* headers and returns 429 problem+json when rate limit exceeded', async () => {
      setupBaseSupabase({ scopes: ['read'] });
      const resetAt = new Date(Date.now() + 45_000).toISOString();
      mockRpc.mockImplementation(async (fnName: string) => {
        if (fnName === 'increment_api_rate_limit') {
          return {
            data: [{ allowed: false, remaining: 0, reset_at: resetAt }],
            error: null,
          };
        }
        return { data: null, error: null };
      });

      const res = await app.request(
        'http://localhost/v1/api/posts',
        { headers: apiHeaders() },
        TEST_ENV
      );

      await expectProblem(res, 429, 'RATE_LIMIT_EXCEEDED');
      expect(res.headers.get('X-RateLimit-Limit')).toBe('120');
      expect(res.headers.get('X-RateLimit-Remaining')).toBe('0');
      expect(Number(res.headers.get('X-RateLimit-Reset'))).toBeGreaterThan(0);
      expect(Number(res.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
    });

    it('returns 404 application/problem+json for unknown /v1/api/unknown routes', async () => {
      setupBaseSupabase({ scopes: ['read'] });
      const res = await app.request(
        'http://localhost/v1/api/unknown',
        { headers: apiHeaders() },
        TEST_ENV
      );
      await expectProblem(res, 404, 'NOT_FOUND');
    });

    it('returns 500 application/problem+json on unhandled error without leaking stack traces', async () => {
      setupBaseSupabase({ scopes: ['read'] }, (table) => {
        if (table === 'posts') {
          throw new Error('sensitive db connection string leaked');
        }
        return null;
      });
      const res = await app.request(
        'http://localhost/v1/api/posts',
        { headers: apiHeaders() },
        TEST_ENV
      );
      const body = await expectProblem(res, 500, 'INTERNAL_ERROR');
      expect(JSON.stringify(body)).not.toContain('sensitive db connection string');
    });

    it('enforces Origin allowlist and exposes rate-limit / idempotency CORS headers', async () => {
      setupBaseSupabase({ scopes: ['read'] }, (table) => {
        if (table === 'posts') {
          return createBuilder({ data: [], error: null });
        }
        return null;
      });

      const preflight = await app.request(
        'http://localhost/v1/api/posts',
        {
          method: 'OPTIONS',
          headers: {
            Origin: 'https://app.jadwaloka.id',
            'Access-Control-Request-Method': 'POST',
            'Access-Control-Request-Headers': 'Authorization, Content-Type, Idempotency-Key',
          },
        },
        TEST_ENV
      );
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe('https://app.jadwaloka.id');
      expect(preflight.headers.get('Access-Control-Allow-Headers')).toContain('Idempotency-Key');

      const allowedRes = await app.request(
        'http://localhost/v1/api/posts',
        {
          headers: apiHeaders({ Origin: 'https://app.jadwaloka.id' }),
        },
        TEST_ENV
      );
      expect(allowedRes.status).toBe(200);
      expect(allowedRes.headers.get('Access-Control-Allow-Origin')).toBe('https://app.jadwaloka.id');
      const expose = allowedRes.headers.get('Access-Control-Expose-Headers') ?? '';
      expect(expose).toContain('X-RateLimit-Limit');
      expect(expose).toContain('X-RateLimit-Remaining');
      expect(expose).toContain('X-RateLimit-Reset');
      expect(expose).toContain('Retry-After');
      expect(expose).toContain('Idempotent-Replayed');

      const disallowedRes = await app.request(
        'http://localhost/v1/api/posts',
        {
          headers: apiHeaders({ Origin: 'https://evil.example' }),
        },
        TEST_ENV
      );
      expect(disallowedRes.headers.get('Access-Control-Allow-Origin')).toBeNull();
    });
  });

  describe('GET /v1/api/whoami', () => {
    it('returns 200 with workspace, user, and static token label', async () => {
      setupBaseSupabase({ scopes: ['read', 'draft'] }, (table, callIdx) => {
        if (table === 'workspace_agent_tokens' && callIdx === 3) {
          return createBuilder({ data: { name: 'CI Deploy Key' }, error: null });
        }
        return null;
      });

      const res = await app.request(
        'http://localhost/v1/api/whoami',
        { headers: apiHeaders() },
        TEST_ENV
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body).toEqual({
        workspace: { id: WORKSPACE_ID, name: 'Test Workspace', role: 'owner' },
        user: { id: USER_ID, email: 'agent@jadwaloka.id' },
        auth: {
          type: 'static',
          tokenId: TOKEN_ID,
          label: 'CI Deploy Key',
          scopes: ['read', 'draft'],
        },
      });
    });

    it('returns 200 with oauth auth type and client_name label for OAuth token', async () => {
      const oauthToken = 'pst_oa_abcdefghijklmnopqrstuvwxyzABCDEFGH123456';
      const grantId = '77777777-7777-4777-8777-777777777777';

      setupBaseSupabase({ scopes: ['read', 'publish'] }, (table, callIdx) => {
        if (table === 'mcp_oauth_tokens') {
          return createBuilder({
            data: {
              id: 'oatok-1',
              grant_id: grantId,
              access_expires_at: new Date(Date.now() + 3600_000).toISOString(),
              revoked_at: null,
              mcp_oauth_grants: {
                id: grantId,
                workspace_id: WORKSPACE_ID,
                user_id: USER_ID,
                scopes: ['read', 'publish'],
                revoked_at: null,
              },
            },
            error: null,
          });
        }
        if (table === 'mcp_oauth_grants' && callIdx === 2) {
          return createBuilder({
            data: {
              id: grantId,
              mcp_oauth_clients: { client_name: 'Jadwaloka CLI' },
            },
            error: null,
          });
        }
        return null;
      });

      const res = await app.request(
        'http://localhost/v1/api/whoami',
        {
          headers: {
            Authorization: `Bearer ${oauthToken}`,
            'Content-Type': 'application/json',
          },
        },
        TEST_ENV
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body).toEqual({
        workspace: { id: WORKSPACE_ID, name: 'Test Workspace', role: 'owner' },
        user: { id: USER_ID, email: 'agent@jadwaloka.id' },
        auth: {
          type: 'oauth',
          tokenId: grantId,
          label: 'Jadwaloka CLI',
          scopes: ['read', 'publish'],
        },
      });
    });

    it('falls back to null label when label lookup fails', async () => {
      setupBaseSupabase({ scopes: ['read'] }, (table, callIdx) => {
        if (table === 'workspace_agent_tokens' && callIdx === 3) {
          return createBuilder({ data: null, error: { message: 'lookup failed' } });
        }
        return null;
      });

      const res = await app.request(
        'http://localhost/v1/api/whoami',
        { headers: apiHeaders() },
        TEST_ENV
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body).toEqual({
        workspace: { id: WORKSPACE_ID, name: 'Test Workspace', role: 'owner' },
        user: { id: USER_ID, email: 'agent@jadwaloka.id' },
        auth: {
          type: 'static',
          tokenId: TOKEN_ID,
          label: null,
          scopes: ['read'],
        },
      });
    });

    it('returns 401 problem+json when Authorization header is missing', async () => {
      const res = await app.request('http://localhost/v1/api/whoami', {}, TEST_ENV);
      await expectProblem(res, 401, 'UNAUTHORIZED');
    });

    it('returns 403 problem+json when token lacks read scope', async () => {
      setupBaseSupabase({ scopes: ['draft'] });
      const res = await app.request(
        'http://localhost/v1/api/whoami',
        { headers: apiHeaders() },
        TEST_ENV
      );
      await expectProblem(res, 403, 'FORBIDDEN');
    });
  });
});
