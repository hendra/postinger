import { describe, expect, it } from 'bun:test';
import { ApiError, createApiClient } from './api-client';

describe('ExtensionApiClient', () => {
  it('sends Bearer token and X-Workspace-Id on workspace-scoped calls and preserves snake_case account fields', async () => {
    const calls: Array<{ url: string; headers: Headers }> = [];
    const client = createApiClient({
      baseUrl: 'https://api.jadwaloka.id',
      getAccessToken: async () => 'jwt-123',
      getWorkspaceId: async () => 'ws-456',
      fetchImpl: async (input, init) => {
        calls.push({ url: String(input), headers: new Headers(init?.headers) });
        return new Response(
          JSON.stringify({
            accounts: [
              {
                id: 'acc-1',
                platform: 'instagram',
                platform_account_id: 'ig-999',
                account_name: 'jadwaloka.id',
                avatar_url: 'https://cdn.test/avatar.jpg',
                status: 'connected',
              },
            ],
          }),
          { status: 200 }
        );
      },
    });

    const accounts = await client.listAccounts();
    expect(calls[0]?.url).toBe('https://api.jadwaloka.id/v1/social-accounts?status=connected');
    expect(calls[0]?.headers.get('Authorization')).toBe('Bearer jwt-123');
    expect(calls[0]?.headers.get('X-Workspace-Id')).toBe('ws-456');
    expect(accounts[0]).toMatchObject({
      id: 'acc-1',
      platform: 'instagram',
      platform_account_id: 'ig-999',
      account_name: 'jadwaloka.id',
      avatar_url: 'https://cdn.test/avatar.jpg',
      status: 'connected',
    });
  });

  it('throws structured ApiError on 401 and media import failure', async () => {
    const client = createApiClient({
      baseUrl: 'https://api.jadwaloka.id',
      getAccessToken: async () => 'expired',
      getWorkspaceId: async () => 'ws-456',
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: 'Sesi berakhir' }), { status: 401 }),
    });

    await expect(client.importMediaFromUrl('https://img.test/a.jpg')).rejects.toMatchObject({
      status: 401,
      message: 'Sesi berakhir',
    });
  });

  it('omits X-Workspace-Id on listWorkspaces', async () => {
    const calls: Array<{ url: string; headers: Headers }> = [];
    const client = createApiClient({
      baseUrl: 'https://api.jadwaloka.id/',
      getAccessToken: async () => 'jwt-123',
      getWorkspaceId: async () => 'ws-456',
      fetchImpl: async (input, init) => {
        calls.push({ url: String(input), headers: new Headers(init?.headers) });
        return new Response(
          JSON.stringify({
            workspaces: [
              { id: 'ws-1', name: 'Personal', isPersonal: true, ownerUserId: 'u-1', role: 'owner' },
            ],
          }),
          { status: 200 }
        );
      },
    });

    const workspaces = await client.listWorkspaces();
    expect(workspaces).toHaveLength(1);
    expect(workspaces[0]?.id).toBe('ws-1');
    expect(calls[0]?.url).toBe('https://api.jadwaloka.id/v1/workspaces');
    expect(calls[0]?.headers.get('Authorization')).toBe('Bearer jwt-123');
    expect(calls[0]?.headers.get('X-Workspace-Id')).toBeNull();
  });

  it('calls listPinterestBoards, listScheduledPosts, createPost, reschedulePost, and cancelPost', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const client = createApiClient({
      baseUrl: 'https://api.jadwaloka.id',
      getAccessToken: async () => 'jwt-123',
      getWorkspaceId: async () => 'ws-456',
      fetchImpl: async (input, init) => {
        calls.push({
          url: String(input),
          method: init?.method ?? 'GET',
          body: typeof init?.body === 'string' ? init.body : undefined,
        });
        const url = String(input);
        if (url.includes('/pinterest-boards')) {
          return new Response(JSON.stringify({ boards: [{ id: 'b-1', name: 'Inspo' }] }), { status: 200 });
        }
        if (url.includes('/v1/posts?')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 'p-1',
                  caption: 'Scheduled post',
                  scheduled_at: '2026-12-08T09:00:00.000Z',
                  status: 'scheduled',
                  post_targets: [
                    {
                      id: 't-1',
                      social_account_id: 'acc-1',
                      platform: 'facebook',
                      status: 'pending',
                      social_accounts: {
                        id: 'acc-1',
                        platform: 'facebook',
                        account_name: 'Jadwaloka Page',
                      },
                    },
                  ],
                },
              ],
              nextCursor: null,
            }),
            { status: 200 }
          );
        }
        if (init?.method === 'POST' && url.endsWith('/v1/posts')) {
          return new Response(
            JSON.stringify({
              post: {
                id: 'p-2',
                caption: 'Hello world',
                scheduled_at: '2026-12-08T09:00:00.000Z',
                status: 'scheduled',
              },
              targets: [],
              dispatch: 'scheduled',
            }),
            {
              status: 201,
            }
          );
        }
        if (init?.method === 'PATCH') {
          return new Response(
            JSON.stringify({
              post: {
                id: 'p-1',
                caption: 'Scheduled post',
                scheduled_at: '2026-12-09T09:00:00.000Z',
                status: 'scheduled',
              },
            }),
            { status: 200 }
          );
        }
        if (init?.method === 'DELETE') {
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      },
    });

    const boards = await client.listPinterestBoards('acc-1');
    expect(boards).toEqual([{ id: 'b-1', name: 'Inspo' }]);

    const scheduled = await client.listScheduledPosts(20);
    expect(scheduled.items).toHaveLength(1);
    expect(scheduled.items[0]?.scheduled_at).toBe('2026-12-08T09:00:00.000Z');
    expect(scheduled.items[0]?.post_targets?.[0]?.platform).toBe('facebook');

    const created = await client.createPost({
      caption: 'Hello world',
      scheduledAt: '2026-12-08T09:00:00.000Z',
      targetAccountIds: ['00000000-0000-0000-0000-000000000001'],
      mediaAssetIds: [],
      platformOptions: {},
      publishNow: false,
    });
    expect(created.post.id).toBe('p-2');
    expect(created.post.scheduled_at).toBe('2026-12-08T09:00:00.000Z');

    const updated = await client.reschedulePost('p-1', '2026-12-09T09:00:00.000Z');
    expect(updated.id).toBe('p-1');
    expect(updated.scheduled_at).toBe('2026-12-09T09:00:00.000Z');

    await client.cancelPost('p-1');

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET https://api.jadwaloka.id/v1/social-accounts/acc-1/pinterest-boards',
      'GET https://api.jadwaloka.id/v1/posts?status=scheduled&limit=20',
      'POST https://api.jadwaloka.id/v1/posts',
      'PATCH https://api.jadwaloka.id/v1/posts/p-1',
      'DELETE https://api.jadwaloka.id/v1/posts/p-1',
    ]);
  });

  it('throws ApiError with 401 when access token is missing', async () => {
    const client = createApiClient({
      baseUrl: 'https://api.jadwaloka.id',
      getAccessToken: async () => null,
      getWorkspaceId: async () => 'ws-456',
    });

    await expect(client.listWorkspaces()).rejects.toBeInstanceOf(ApiError);
    await expect(client.listWorkspaces()).rejects.toMatchObject({ status: 401 });
  });

  it('calls getMe, listPosts with status filter, listMedia, and getPost', async () => {
    const calls: Array<{ url: string; method: string; headers: Headers }> = [];
    const client = createApiClient({
      baseUrl: 'https://api.jadwaloka.id',
      getAccessToken: async () => 'jwt-123',
      getWorkspaceId: async () => 'ws-team',
      fetchImpl: async (input, init) => {
        const url = String(input);
        calls.push({ url, method: init?.method ?? 'GET', headers: new Headers(init?.headers) });
        if (url.endsWith('/v1/me')) {
          return new Response(
            JSON.stringify({
              profile: { id: 'user-1', email: 'member@jadwaloka.id' },
              workspace: { id: 'ws-team', name: 'Team WS', role: 'member' },
            }),
            { status: 200 }
          );
        }
        if (url.includes('/v1/posts?')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 'draft-1',
                  user_id: 'user-1',
                  caption: 'Draft idea',
                  scheduled_at: null,
                  status: 'draft',
                  rejection_reason: 'Add hashtags',
                  media_asset_ids: [],
                  post_targets: [],
                },
              ],
              nextCursor: 'cur-2',
            }),
            { status: 200 }
          );
        }
        if (url.endsWith('/v1/posts/draft-1')) {
          return new Response(
            JSON.stringify({
              post: {
                id: 'draft-1',
                caption: 'Draft idea',
                scheduled_at: null,
                status: 'draft',
              },
            }),
            { status: 200 }
          );
        }
        if (url.endsWith('/v1/media')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 'media-1',
                  object_key: 'uploads/u/a.jpg',
                  content_type: 'image/jpeg',
                  size_bytes: 1234,
                  status: 'attached',
                  previewUrl: 'https://cdn.test/signed-a.jpg',
                },
              ],
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      },
    });

    const me = await client.getMe();
    expect(me.profile.id).toBe('user-1');
    expect(me.workspace).toEqual({ id: 'ws-team', name: 'Team WS', role: 'member' });

    const draftsPage = await client.listPosts({
      status: 'draft,pending_approval',
      limit: 50,
      cursor: 'cur-1',
    });
    expect(draftsPage.items[0]).toMatchObject({
      id: 'draft-1',
      scheduled_at: null,
      status: 'draft',
      rejection_reason: 'Add hashtags',
    });
    expect(draftsPage.nextCursor).toBe('cur-2');

    const post = await client.getPost('draft-1');
    expect(post.id).toBe('draft-1');

    const media = await client.listMedia();
    expect(media[0]?.previewUrl).toBe('https://cdn.test/signed-a.jpg');

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET https://api.jadwaloka.id/v1/me',
      'GET https://api.jadwaloka.id/v1/posts?status=draft%2Cpending_approval&limit=50&cursor=cur-1',
      'GET https://api.jadwaloka.id/v1/posts/draft-1',
      'GET https://api.jadwaloka.id/v1/media',
    ]);
    expect(calls[0]?.headers.get('X-Workspace-Id')).toBe('ws-team');
  });

  it('supports draft creation, editing, submit, withdraw, approve, reject, and delete', async () => {
    const calls: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
    const client = createApiClient({
      baseUrl: 'https://api.jadwaloka.id',
      getAccessToken: async () => 'jwt-123',
      getWorkspaceId: async () => 'ws-456',
      fetchImpl: async (input, init) => {
        const url = String(input);
        const body =
          typeof init?.body === 'string'
            ? (JSON.parse(init.body) as Record<string, unknown>)
            : undefined;
        calls.push({ url, method: init?.method ?? 'GET', body });

        if (url.endsWith('/v1/posts') && init?.method === 'POST') {
          return new Response(
            JSON.stringify({
              post: { id: 'p-draft', caption: 'Rough idea', scheduled_at: null, status: 'draft' },
              targets: [],
              dispatch: 'draft',
            }),
            { status: 201 }
          );
        }
        if (url.endsWith('/v1/posts/p-draft/approve')) {
          return new Response(
            JSON.stringify({
              post: {
                id: 'p-draft',
                caption: 'Updated idea',
                scheduled_at: '2026-12-09T09:00:00.000Z',
                status: 'scheduled',
              },
              dispatch: 'scheduled',
            }),
            { status: 200 }
          );
        }
        if (init?.method === 'DELETE') {
          return new Response(
            JSON.stringify({ ok: true, id: 'p-draft', action: 'deleted' }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            post: {
              id: 'p-draft',
              caption: 'Updated idea',
              scheduled_at: null,
              status: 'pending_approval',
            },
          }),
          { status: 200 }
        );
      },
    });

    const draftRes = await client.createDraft({
      caption: 'Rough idea',
      targetAccountIds: [],
      mediaAssetIds: [],
      platformOptions: {},
    });
    expect(draftRes.dispatch).toBe('draft');
    expect(draftRes.post.scheduled_at).toBeNull();

    await client.updatePost('p-draft', {
      caption: 'Updated idea',
      targetAccountIds: ['00000000-0000-0000-0000-000000000001'],
    });
    await client.submitPost('p-draft', { scheduledAt: null });
    await client.withdrawPost('p-draft');
    const approved = await client.approvePost('p-draft', {
      scheduledAt: '2026-12-09T09:00:00.000Z',
    });
    expect(approved.dispatch).toBe('scheduled');
    await client.rejectPost('p-draft', { reason: 'Add CTA' });
    const deleted = await client.deletePost('p-draft');
    expect(deleted).toEqual({ ok: true, id: 'p-draft', action: 'deleted' });

    expect(calls).toEqual([
      {
        method: 'POST',
        url: 'https://api.jadwaloka.id/v1/posts',
        body: {
          caption: 'Rough idea',
          targetAccountIds: [],
          mediaAssetIds: [],
          platformOptions: {},
          status: 'draft',
          saveAsDraft: true,
        },
      },
      {
        method: 'PATCH',
        url: 'https://api.jadwaloka.id/v1/posts/p-draft',
        body: {
          caption: 'Updated idea',
          targetAccountIds: ['00000000-0000-0000-0000-000000000001'],
        },
      },
      {
        method: 'POST',
        url: 'https://api.jadwaloka.id/v1/posts/p-draft/submit',
        body: { scheduledAt: null },
      },
      {
        method: 'POST',
        url: 'https://api.jadwaloka.id/v1/posts/p-draft/withdraw',
        body: {},
      },
      {
        method: 'POST',
        url: 'https://api.jadwaloka.id/v1/posts/p-draft/approve',
        body: { scheduledAt: '2026-12-09T09:00:00.000Z' },
      },
      {
        method: 'POST',
        url: 'https://api.jadwaloka.id/v1/posts/p-draft/reject',
        body: { reason: 'Add CTA' },
      },
      {
        method: 'DELETE',
        url: 'https://api.jadwaloka.id/v1/posts/p-draft',
        body: undefined,
      },
    ]);
  });

  it('propagates 403 ApiError when a member tries to schedule directly', async () => {
    const client = createApiClient({
      baseUrl: 'https://api.jadwaloka.id',
      getAccessToken: async () => 'jwt-member',
      getWorkspaceId: async () => 'ws-team',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            error: 'Anggota tim harus mengajukan postingan untuk persetujuan sebelum dijadwalkan atau dipublikasikan.',
          }),
          { status: 403 }
        ),
    });

    await expect(
      client.createPost({
        caption: 'Direct publish attempt',
        scheduledAt: '2026-12-09T09:00:00.000Z',
        targetAccountIds: ['00000000-0000-0000-0000-000000000001'],
        mediaAssetIds: [],
        platformOptions: {},
        publishNow: false,
      })
    ).rejects.toMatchObject({
      status: 403,
    });
  });
});
