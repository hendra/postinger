import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@postinger/db';
import * as analyticsSyncModule from '../cron/analytics-sync';
import { app } from '../index';
import { TEST_ENV, USER_ID, createBuilder } from '../test/helpers';

const mockGetUser = mock();
const mockFrom = mock();
const mockSyncWorkspaceAnalytics = mock();
const auth = { Authorization: 'Bearer jwt', 'Content-Type': 'application/json' };
const workspaceId = '33333333-3333-4333-8333-333333333333';

function mockWorkspace() {
  return {
    profiles: createBuilder({ data: { id: USER_ID, role: 'user' }, error: null }),
    workspace_members: createBuilder({
      data: { role: 'owner', workspace_id: workspaceId, workspaces: { id: workspaceId, name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } },
      error: null,
    }),
    workspaces: createBuilder({ data: { id: workspaceId, name: 'Personal', is_personal: true }, error: null }),
  };
}

describe('analytics routes', () => {
  beforeEach(() => {
    mockGetUser.mockReset();
    mockFrom.mockReset();
    mockSyncWorkspaceAnalytics.mockReset();
    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation((() => ({ auth: { getUser: mockGetUser }, from: mockFrom })) as any);
    spyOn(dbModule, 'createSupabaseUser').mockImplementation((() => ({ from: mockFrom })) as any);
    spyOn(analyticsSyncModule, 'syncWorkspaceAnalytics').mockImplementation((...args: unknown[]) => (mockSyncWorkspaceAnalytics as any)(...args));
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID, email: 'u@test.id' } }, error: null });
  });

  afterEach(() => {
    mock.restore();
  });

  it('rejects unauthenticated overview requests', async () => {
    const res = await app.request('http://localhost/v1/analytics/overview', {}, TEST_ENV);
    expect(res.status).toBe(401);
  });

  it('rejects invalid range, platform, and accountId', async () => {
    const tables = mockWorkspace();
    mockFrom.mockImplementation((table: string) => (tables as any)[table] ?? createBuilder({ data: null, error: null }));

    for (const query of ['range=14d', 'platform=myspace', 'accountId=not-a-uuid']) {
      const res = await app.request(`http://localhost/v1/analytics/overview?${query}`, { headers: auth }, TEST_ENV);
      expect(res.status).toBe(400);
    }
  });

  it('returns workspace-scoped aggregated overview and permissionRequired count', async () => {
    const tables = mockWorkspace();
    const analyticsRows = [
      {
        post_target_id: 'pt-1',
        post_id: 'post-1',
        workspace_id: workspaceId,
        platform: 'youtube',
        views: 100,
        impressions: null,
        reach: null,
        likes: 5,
        comments: 2,
        shares: null,
        saves: null,
        sync_status: 'ok',
        fetched_at: '2026-12-02T00:00:00Z',
        updated_at: '2026-12-02T00:00:00Z',
        posts: { caption: 'Halo', scheduled_at: '2026-12-01T00:00:00Z' },
        post_targets: { platform: 'youtube', published_at: '2026-12-01T00:00:00Z' },
      },
      {
        post_target_id: 'pt-2',
        post_id: 'post-2',
        workspace_id: workspaceId,
        platform: 'instagram',
        views: null,
        impressions: 50,
        reach: 40,
        likes: 3,
        comments: 1,
        shares: 2,
        saves: null,
        sync_status: 'permission_required',
        fetched_at: null,
        updated_at: '2026-12-02T00:00:00Z',
        posts: { caption: 'Konten IG', scheduled_at: '2026-12-02T00:00:00Z' },
        post_targets: { platform: 'instagram', published_at: '2026-12-02T00:00:00Z' },
      },
      {
        post_target_id: 'pt-old',
        post_id: 'post-old',
        workspace_id: workspaceId,
        platform: 'youtube',
        views: 999,
        impressions: null,
        reach: null,
        likes: 99,
        comments: 99,
        shares: null,
        saves: null,
        sync_status: 'ok',
        fetched_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
        posts: { caption: 'Old', scheduled_at: '2025-01-01T00:00:00Z' },
        post_targets: { platform: 'youtube', published_at: '2025-01-01T00:00:00Z' },
      },
    ];

    const analyticsBuilder = createBuilder({ data: analyticsRows, error: null });
    const eqCalls: Array<[string, unknown]> = [];
    (analyticsBuilder as any).eq = mock((key: string, value: unknown) => { eqCalls.push([key, value]); return analyticsBuilder; });

    mockFrom.mockImplementation((table: string) => {
      if ((tables as any)[table]) return (tables as any)[table];
      if (table === 'post_target_analytics') return analyticsBuilder;
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request('http://localhost/v1/analytics/overview?range=30d', { headers: auth }, TEST_ENV);
    expect(res.status).toBe(200);
    const body = await res.json() as any;

    expect(eqCalls).toContainEqual(['workspace_id', workspaceId]);
    expect(body.totals.publishedTargets).toBe(2);
    expect(body.totals.publishedPosts).toBe(2);
    expect(body.totals.views).toBe(100);
    expect(body.totals.impressions).toBe(50);
    expect(body.totals.likes).toBe(8);
    expect(body.totals.saves).toBeNull();
    expect(body.totals.lastSyncedAt).toBe('2026-12-02T00:00:00Z');
    expect(body.syncHealth.permissionRequired).toBe(1);
    expect(body.byPlatform).toEqual(expect.arrayContaining([
      expect.objectContaining({ platform: 'youtube', publishedTargets: 1, views: 100, likes: 5 }),
      expect.objectContaining({ platform: 'instagram', publishedTargets: 1, impressions: 50, likes: 3 }),
    ]));
  });

  it('enforces cooldown using updated_at on manual sync', async () => {
    const tables = mockWorkspace();
    const cooldownBuilder = createBuilder({ data: [{ updated_at: new Date().toISOString() }], error: null });
    mockFrom.mockImplementation((table: string) => {
      if ((tables as any)[table]) return (tables as any)[table];
      if (table === 'post_target_analytics') return cooldownBuilder;
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request('http://localhost/v1/analytics/sync', { method: 'POST', headers: auth }, TEST_ENV);
    expect(res.status).toBe(429);
    expect(mockSyncWorkspaceAnalytics).not.toHaveBeenCalled();
  });

  it('returns sync stats when manual sync is allowed', async () => {
    const tables = mockWorkspace();
    const cooldownBuilder = createBuilder({ data: [], error: null });
    mockFrom.mockImplementation((table: string) => {
      if ((tables as any)[table]) return (tables as any)[table];
      if (table === 'post_target_analytics') return cooldownBuilder;
      return createBuilder({ data: null, error: null });
    });
    mockSyncWorkspaceAnalytics.mockResolvedValue({ synced: 2, permissionRequired: 1, unavailable: 0, failed: 0 });

    const res = await app.request('http://localhost/v1/analytics/sync', { method: 'POST', headers: auth }, TEST_ENV);
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body).toEqual({ synced: 2, permissionRequired: 1, unavailable: 0, failed: 0 });
    expect(mockSyncWorkspaceAnalytics).toHaveBeenCalledWith(expect.anything(), { workspaceId, limit: 20, force: true });
  });
});
