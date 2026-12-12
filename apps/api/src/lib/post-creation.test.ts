import { describe, expect, it } from 'bun:test';
import { attachMediaAssets, createScheduledPost, rollbackAttachedMediaAssets, validatePendingMediaAssets } from './post-creation';

function createBuilder(result: { data: any; error: any; count?: number | null }) {
  const b: any = {
    select: () => b,
    insert: () => b,
    update: () => b,
    delete: () => b,
    eq: () => b,
    gte: () => b,
    lt: () => b,
    in: () => b,
    is: () => b,
    single: async () => result,
    maybeSingle: async () => result,
    then: (resolve: any) => Promise.resolve(result).then(resolve),
  };
  return b;
}

describe('createScheduledPost', () => {
  it('blocks staging scheduled publishing while staging shares production storage', async () => {
    const result = await createScheduledPost({
      db: { from: () => { throw new Error('database must not be touched'); } } as any,
      adminDb: { from: () => { throw new Error('database must not be touched'); } } as any,
      env: { API_PUBLIC_URL: 'https://postinger-api.nicholash3ndra.workers.dev' } as any,
      workspaceId: 'workspace-staging',
      userId: 'user-staging',
      input: {
        caption: 'staging post',
        scheduledAt: '2030-01-01T00:00:00.000Z',
        targetAccountIds: ['11111111-1111-4111-8111-111111111111'],
      },
    });

    expect(result).toMatchObject({ ok: false, status: 409, code: 'INVALID_STATE' });
  });

  it('reads social_accounts via adminDb rather than db so JWT callers do not fail column-revoked token checks', async () => {
    const dbTablesCalled: string[] = [];
    const adminTablesCalled: string[] = [];

    const db: any = {
      from: (table: string) => {
        dbTablesCalled.push(table);
        if (table === 'social_accounts') {
          return createBuilder({
            data: null,
            error: { code: '42501', message: 'permission denied for table social_accounts' },
          });
        }
        if (table === 'posts') {
          return createBuilder({
            data: {
              id: '44444444-4444-4444-8444-444444444444',
              caption: 'hello',
              scheduled_at: '2026-12-20T10:00:00Z',
              status: 'scheduled',
              media_asset_ids: [],
              platform_options: {},
              created_at: '2026-12-07T00:00:00Z',
              updated_at: '2026-12-07T00:00:00Z',
            },
            error: null,
          });
        }
        if (table === 'post_targets') {
          return createBuilder({
            data: [
              {
                id: '55555555-5555-4555-8555-555555555555',
                post_id: '44444444-4444-4444-8444-444444444444',
                social_account_id: '11111111-1111-4111-8111-111111111111',
                platform: 'facebook',
                status: 'pending',
                platform_options: {},
                created_at: '2026-12-07T00:00:00Z',
              },
            ],
            error: null,
          });
        }
        return createBuilder({ data: null, error: null });
      },
    };

    const adminDb: any = {
      from: (table: string) => {
        adminTablesCalled.push(table);
        if (table === 'social_accounts') {
          return createBuilder({
            data: [
              {
                id: '11111111-1111-4111-8111-111111111111',
                platform: 'facebook',
                status: 'connected',
              },
            ],
            error: null,
          });
        }
        return createBuilder({ data: null, error: null });
      },
    };

    const result = await createScheduledPost({
      db,
      adminDb,
      env: {
        TIGRIS_ACCESS_KEY_ID: 'key',
        TIGRIS_SECRET_ACCESS_KEY: 'sec',
        TIGRIS_BUCKET: 'bucket',
      },
      workspaceId: '22222222-2222-4222-8222-222222222222',
      userId: '33333333-3333-4333-8333-333333333333',
      input: {
        caption: 'hello',
        scheduledAt: '2026-12-20T10:00:00Z',
        targetAccountIds: ['11111111-1111-4111-8111-111111111111'],
        mediaAssetIds: [],
      },
    });

    expect(result.ok).toBe(true);
    expect(adminTablesCalled).toContain('social_accounts');
    expect(dbTablesCalled).not.toContain('social_accounts');
  });
});

describe('media reuse', () => {
  it('allows attached media to be reused in the same workspace', async () => {
    const db: any = {
      from: (table: string) => {
        if (table === 'media_assets') {
          return createBuilder({ data: { id: 'asset-1', status: 'attached' }, error: null });
        }
        return createBuilder({ data: null, error: null });
      },
    };

    const res = await validatePendingMediaAssets({
      db,
      workspaceId: 'ws-1',
      assetIds: ['asset-1'],
    });

    expect(res).toEqual({ ok: true });
  });

  it('rejects deleting media assets', async () => {
    const db: any = {
      from: (table: string) => {
        if (table === 'media_assets') {
          return createBuilder({ data: { id: 'asset-1', status: 'deleting' }, error: null });
        }
        return createBuilder({ data: null, error: null });
      },
    };

    const res = await validatePendingMediaAssets({
      db,
      workspaceId: 'ws-1',
      assetIds: ['asset-1'],
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(409);
  });

  it('attachMediaAssets succeeds when media is already attached (reuse) without rollback', async () => {
    const calls: Array<{ table: string; op: string }> = [];
    let mediaMaybeSingleCount = 0;
    const adminDb: any = {
      from: (table: string) => {
        const b: any = {
          select: () => { calls.push({ table, op: 'select' }); return b; },
          update: () => { calls.push({ table, op: 'update' }); return b; },
          eq: () => b,
          in: () => b,
          or: () => b,
          maybeSingle: async () => {
            if (table === 'media_assets') {
              mediaMaybeSingleCount++;
              // 1st: pending->attached claim returns null (already attached)
              if (mediaMaybeSingleCount === 1) return { data: null, error: null };
              // 2nd: reuse check sees attached
              return { data: { id: 'asset-1', status: 'attached' }, error: null };
            }
            return { data: null, error: null };
          },
          then: (resolve: any) => Promise.resolve({ data: [], error: null }).then(resolve),
        };
        return b;
      },
    };

    const res = await attachMediaAssets({
      adminDb,
      workspaceId: 'ws-1',
      postId: 'post-2',
      assetIds: ['asset-1'],
    });

    expect(res).toEqual({ ok: true, attachedIds: [] });
    // no rollback to pending should happen
    expect(calls.filter((c) => c.table === 'posts')).toHaveLength(0);
  });

  it('rollbackAttachedMediaAssets does not detach media still referenced by another post', async () => {
    const updates: any[] = [];
    const adminDb: any = {
      from: (table: string) => {
        const b: any = {
          select: () => b,
          update: (payload: any) => { updates.push({ table, payload }); return b; },
          eq: () => b,
          in: () => b,
          or: () => b,
          maybeSingle: async () => ({ data: null, error: null }),
          then: (resolve: any) => {
            if (table === 'posts') {
              return Promise.resolve({ data: [{ id: 'post-other', media_asset_ids: ['asset-1'] }], error: null }).then(resolve);
            }
            return Promise.resolve({ data: null, error: null }).then(resolve);
          },
        };
        return b;
      },
    };

    await rollbackAttachedMediaAssets({
      adminDb,
      workspaceId: 'ws-1',
      assetIds: ['asset-1'],
    });

    // referenced by another post => no status revert
    expect(updates).toHaveLength(0);
  });

  it('rollbackAttachedMediaAssets reverts when only the excluded (rolled-back) post references the media', async () => {
    const updates: any[] = [];
    const adminDb: any = {
      from: (table: string) => {
        const b: any = {
          select: () => b,
          update: (payload: any) => { updates.push({ table, payload }); return b; },
          eq: () => b,
          in: () => b,
          or: () => b,
          maybeSingle: async () => ({ data: null, error: null }),
          then: (resolve: any) => {
            if (table === 'posts') {
              return Promise.resolve({ data: [{ id: 'post-being-created', media_asset_ids: ['asset-1'] }], error: null }).then(resolve);
            }
            return Promise.resolve({ data: null, error: null }).then(resolve);
          },
        };
        return b;
      },
    };

    await rollbackAttachedMediaAssets({
      adminDb,
      workspaceId: 'ws-1',
      assetIds: ['asset-1'],
      excludePostId: 'post-being-created',
    });

    expect(updates).toContainEqual({ table: 'media_assets', payload: { status: 'pending', attached_post_id: null } });
  });

  it('rollbackAttachedMediaAssets fails closed when ref lookup errors', async () => {
    const updates: any[] = [];
    const adminDb: any = {
      from: (table: string) => {
        const b: any = {
          select: () => b,
          update: (payload: any) => { updates.push({ table, payload }); return b; },
          eq: () => b,
          in: () => b,
          or: () => b,
          maybeSingle: async () => ({ data: null, error: null }),
          then: (resolve: any) => {
            if (table === 'posts') {
              return Promise.resolve({ data: null, error: { message: 'db down' } }).then(resolve);
            }
            return Promise.resolve({ data: null, error: null }).then(resolve);
          },
        };
        return b;
      },
    };

    await rollbackAttachedMediaAssets({
      adminDb,
      workspaceId: 'ws-1',
      assetIds: ['asset-1'],
    });

    expect(updates).toHaveLength(0);
  });
});
