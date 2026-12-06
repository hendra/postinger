import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_ENV } from '../test/helpers';

const mockFrom = vi.fn();
const mockDecryptToken = vi.fn();
const mockEncryptToken = vi.fn();
const mockRefreshOAuthToken = vi.fn();
const mockGetAnalyticsFetcher = vi.fn();

vi.mock('@postinger/db', () => ({
  createSupabaseAdmin: vi.fn(() => ({ from: mockFrom })),
}));

vi.mock('../lib/crypto', () => ({
  decryptToken: (...args: unknown[]) => mockDecryptToken(...args),
  encryptToken: (...args: unknown[]) => mockEncryptToken(...args),
}));

vi.mock('../lib/oauth', () => ({
  refreshOAuthToken: (...args: unknown[]) => mockRefreshOAuthToken(...args),
}));

vi.mock('../analytics', async () => {
  const actual = await vi.importActual<typeof import('../analytics')>('../analytics');
  return {
    ...actual,
    getAnalyticsFetcher: (...args: unknown[]) => mockGetAnalyticsFetcher(...args),
  };
});

const { syncWorkspaceAnalytics } = await import('./analytics-sync');
const { AnalyticsFetchError } = await import('../analytics');

function makeBuilder(result: { data?: unknown; error?: unknown }) {
  const builder: any = {};
  for (const m of ['select', 'insert', 'update', 'upsert', 'delete', 'eq', 'neq', 'gte', 'lt', 'lte', 'in', 'is', 'or', 'order', 'limit', 'not', 'single', 'maybeSingle']) {
    builder[m] = vi.fn(() => builder);
  }
  builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve);
  return builder;
}

describe('syncWorkspaceAnalytics', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDecryptToken.mockResolvedValue('access-token');
    mockEncryptToken.mockResolvedValue('encrypted');
    mockRefreshOAuthToken.mockResolvedValue({ accessToken: 'new-access', refreshToken: 'new-refresh', expiresAt: null, raw: {} });
  });

  it('marks demo-* targets as unavailable without fetching providers', async () => {
    const upserts: any[] = [];
    mockFrom.mockImplementation((table: string) => {
      if (table === 'post_targets') return makeBuilder({ data: [{ id: 't1', post_id: 'p1', workspace_id: 'w1', social_account_id: 'a1', platform: 'youtube', external_post_id: 'demo-123', published_at: '2026-12-01T00:00:00Z', social_accounts: { id: 'a1', platform_account_id: 'ch', encrypted_access_token: 'enc', encrypted_refresh_token: null, token_expires_at: null } }], error: null });
      if (table === 'post_target_analytics') {
        const builder = makeBuilder({ data: [], error: null });
        builder.upsert = vi.fn((payload: any) => { upserts.push(payload); return builder; });
        return builder;
      }
      return makeBuilder({ data: null, error: null });
    });

    const stats = await syncWorkspaceAnalytics(TEST_ENV as any, { limit: 20, force: true });

    expect(stats).toEqual({ synced: 0, permissionRequired: 0, unavailable: 1, failed: 0 });
    expect(mockGetAnalyticsFetcher).not.toHaveBeenCalled();
    expect(upserts[0]).toMatchObject({ post_target_id: 't1', sync_status: 'unavailable', fetched_at: null });
  });

  it('prioritizes unsynced and stalest targets and skips recently synced ones in cron runs', async () => {
    const upserts: any[] = [];
    const now = Date.now();
    const targets = [
      { id: 'fresh', post_id: 'p1', workspace_id: 'w1', social_account_id: 'a1', platform: 'youtube', external_post_id: 'vid-fresh', published_at: new Date(now - 2 * 86400000).toISOString(), social_accounts: { id: 'a1', platform_account_id: 'ch', encrypted_access_token: 'enc', encrypted_refresh_token: null, token_expires_at: null } },
      { id: 'stale', post_id: 'p2', workspace_id: 'w1', social_account_id: 'a1', platform: 'youtube', external_post_id: 'vid-stale', published_at: new Date(now - 3 * 86400000).toISOString(), social_accounts: { id: 'a1', platform_account_id: 'ch', encrypted_access_token: 'enc', encrypted_refresh_token: null, token_expires_at: null } },
      { id: 'new', post_id: 'p3', workspace_id: 'w1', social_account_id: 'a1', platform: 'youtube', external_post_id: 'vid-new', published_at: new Date(now - 1 * 86400000).toISOString(), social_accounts: { id: 'a1', platform_account_id: 'ch', encrypted_access_token: 'enc', encrypted_refresh_token: null, token_expires_at: null } },
    ];
    const analyticsRows = [
      { post_target_id: 'fresh', fetched_at: new Date(now - 10 * 60 * 1000).toISOString(), updated_at: new Date(now - 10 * 60 * 1000).toISOString() },
      { post_target_id: 'stale', fetched_at: new Date(now - 2 * 86400000).toISOString(), updated_at: new Date(now - 2 * 86400000).toISOString() },
    ];

    mockFrom.mockImplementation((table: string) => {
      if (table === 'post_targets') return makeBuilder({ data: targets, error: null });
      if (table === 'post_target_analytics') {
        const builder = makeBuilder({ data: analyticsRows, error: null });
        builder.upsert = vi.fn((payload: any) => { upserts.push(payload); return builder; });
        return builder;
      }
      return makeBuilder({ data: null, error: null });
    });

    const fetcher = vi.fn().mockResolvedValue({ metrics: { views: 1, impressions: null, reach: null, likes: 1, comments: 0, shares: null, saves: null }, raw: {} });
    mockGetAnalyticsFetcher.mockReturnValue(fetcher);

    const stats = await syncWorkspaceAnalytics(TEST_ENV as any, { limit: 20 });

    expect(stats.synced).toBe(2);
    expect(upserts.map((row) => row.post_target_id)).toEqual(['new', 'stale']);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('records permission_required and continues remaining targets', async () => {
    const upserts: any[] = [];
    const targets = [
      { id: 't1', post_id: 'p1', workspace_id: 'w1', social_account_id: 'a1', platform: 'youtube', external_post_id: 'vid-1', published_at: '2026-12-01T00:00:00Z', social_accounts: { id: 'a1', platform_account_id: 'ch', encrypted_access_token: 'enc', encrypted_refresh_token: null, token_expires_at: null } },
      { id: 't2', post_id: 'p2', workspace_id: 'w1', social_account_id: 'a1', platform: 'youtube', external_post_id: 'vid-2', published_at: '2026-12-01T00:00:00Z', social_accounts: { id: 'a1', platform_account_id: 'ch', encrypted_access_token: 'enc', encrypted_refresh_token: null, token_expires_at: null } },
    ];
    mockFrom.mockImplementation((table: string) => {
      if (table === 'post_targets') return makeBuilder({ data: targets, error: null });
      if (table === 'post_target_analytics') {
        const builder = makeBuilder({ data: [], error: null });
        builder.upsert = vi.fn((payload: any) => { upserts.push(payload); return builder; });
        return builder;
      }
      return makeBuilder({ data: null, error: null });
    });

    const fetcher = vi.fn()
      .mockRejectedValueOnce(new AnalyticsFetchError('forbidden', { code: 'permission_required', retryable: false, status: 403 }))
      .mockResolvedValueOnce({ metrics: { views: 7, impressions: null, reach: null, likes: 1, comments: 0, shares: null, saves: null }, raw: { ok: true } });
    mockGetAnalyticsFetcher.mockReturnValue(fetcher);

    const stats = await syncWorkspaceAnalytics(TEST_ENV as any, { limit: 20, force: true });

    expect(stats).toEqual({ synced: 1, permissionRequired: 1, unavailable: 0, failed: 0 });
    expect(upserts).toHaveLength(2);
    expect(upserts[0]).toMatchObject({ post_target_id: 't1', sync_status: 'permission_required', fetched_at: null });
    expect(upserts[1]).toMatchObject({ post_target_id: 't2', sync_status: 'ok', views: 7 });
  });
});
