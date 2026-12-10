import { describe, expect, it } from 'bun:test';
import { createScheduledPost } from './post-creation';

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
