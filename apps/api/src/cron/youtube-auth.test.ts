import { describe, expect, it, mock } from 'bun:test';

describe('youtube auth lifecycle', () => {
  it('treats invalid_grant as permanent and creates deletion request', async () => {
    const updates: any[] = [];
    const inserts: any[] = [];
    const account = {
      id: 'acc-yt-1',
      workspace_id: 'ws-1',
      platform: 'youtube',
      platform_account_id: 'chan-1',
      status: 'connected',
      encrypted_access_token: 'enc-at',
      encrypted_refresh_token: 'enc-rt',
      token_expires_at: null,
      last_auth_verified_at: '2026-12-01T00:00:00.000Z',
      auth_verification_next_at: null,
      auth_verification_fail_count: 0,
    };

    mock.module('@jadwaloka/db', () => ({
      createSupabaseAdmin: () => ({
        from: (table: string) => {
          const q: any = { table, filters: [] };
          const b: any = {
            select: () => b,
            update: (d: any) => { q.update = d; updates.push({ table, data: d }); return b; },
            insert: (d: any) => { q.insert = d; inserts.push({ table, data: d }); return b; },
            delete: () => b,
            eq: () => b,
            in: () => b,
            is: () => b,
            lte: () => b,
            or: () => b,
            order: () => b,
            limit: () => b,
            maybeSingle: async () => ({ data: null, error: null }),
            single: async () => ({ data: { id: 'del-1', confirmation_code: 'c', status: 'pending' }, error: null }),
            then: (resolve: any) => {
              if (table === 'social_accounts' && !q.update) return Promise.resolve({ data: [account], error: null }).then(resolve);
              if (table === 'post_targets' && !q.update) return Promise.resolve({ data: [], error: null }).then(resolve);
              return Promise.resolve({ data: q.update ? [] : [], error: null }).then(resolve);
            },
          };
          return b;
        },
      }),
    }));
    mock.module('../lib/crypto', () => ({
      decryptToken: async () => 'refresh-token',
      encryptToken: async (v: string) => `enc:${v}`,
    }));
    mock.module('../lib/oauth', () => ({
      refreshOAuthToken: async () => { const e: any = new Error('invalid_grant'); e.code = 'oauth_invalid_grant'; e.status = 400; throw e; },
    }));

    const { verifyYouTubeAuthorizations } = await import('./youtube-auth');
    const res = await verifyYouTubeAuthorizations({ SUPABASE_URL: 'x', SUPABASE_SERVICE_ROLE_KEY: 'y', TOKEN_ENCRYPTION_KEY: 'k' } as any, 10);
    expect(res.revoked).toBe(1);
    expect(updates.some((u) => u.table === 'social_accounts' && u.data.status === 'revoked')).toBe(true);
    expect(inserts.some((i) => i.table === 'platform_data_deletion_requests' && i.data.provider === 'youtube')).toBe(true);
  });

  it('preserves credentials on transient refresh failure', async () => {
    const updates: any[] = [];
    const account = {
      id: 'acc-yt-2', workspace_id: 'ws-1', platform: 'youtube', platform_account_id: 'chan-2', status: 'connected',
      encrypted_access_token: 'enc-at', encrypted_refresh_token: 'enc-rt', token_expires_at: null,
      last_auth_verified_at: null, auth_verification_next_at: null, auth_verification_fail_count: 0,
    };
    mock.module('@jadwaloka/db', () => ({
      createSupabaseAdmin: () => ({
        from: (table: string) => {
          const q: any = { table };
          const b: any = {
            select: () => b, update: (d: any) => { q.update = d; updates.push({ table, data: d }); return b; }, insert: () => b, delete: () => b,
            eq: () => b, in: () => b, is: () => b, lte: () => b, or: () => b, order: () => b, limit: () => b,
            maybeSingle: async () => ({ data: null, error: null }), single: async () => ({ data: null, error: null }),
            then: (resolve: any) => Promise.resolve({ data: table === 'social_accounts' && !q.update ? [account] : [], error: null }).then(resolve),
          }; return b;
        },
      }),
    }));
    mock.module('../lib/crypto', () => ({ decryptToken: async () => 'refresh-token', encryptToken: async (v: string) => `enc:${v}` }));
    mock.module('../lib/oauth', () => ({ refreshOAuthToken: async () => { const e: any = new Error('timeout'); e.code = 'oauth_refresh_failed'; e.status = 503; throw e; } }));

    const { verifyYouTubeAuthorizations } = await import('./youtube-auth');
    const res = await verifyYouTubeAuthorizations({ SUPABASE_URL: 'x', SUPABASE_SERVICE_ROLE_KEY: 'y', TOKEN_ENCRYPTION_KEY: 'k' } as any, 10);
    expect(res.transient).toBe(1);
    expect(updates.some((u) => u.table === 'social_accounts' && u.data.status === 'revoked')).toBe(false);
    expect(updates.some((u) => u.table === 'social_accounts' && typeof u.data.auth_verification_next_at === 'string')).toBe(true);
  });
});
