import { describe, expect, it } from 'bun:test';
import { ApiError, createApiClient } from './api-client';

describe('ExtensionApiClient', () => {
  it('sends Bearer token and X-Workspace-Id on workspace-scoped calls and preserves snake_case account fields', async () => {
    const calls: Array<{ url: string; headers: Headers }> = [];
    const client = createApiClient({
      baseUrl: 'https://api.postinger.id',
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
                account_name: 'postinger.id',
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
    expect(calls[0]?.url).toBe('https://api.postinger.id/v1/social-accounts?status=connected');
    expect(calls[0]?.headers.get('Authorization')).toBe('Bearer jwt-123');
    expect(calls[0]?.headers.get('X-Workspace-Id')).toBe('ws-456');
    expect(accounts[0]).toMatchObject({
      id: 'acc-1',
      platform: 'instagram',
      platform_account_id: 'ig-999',
      account_name: 'postinger.id',
      avatar_url: 'https://cdn.test/avatar.jpg',
      status: 'connected',
    });
  });

  it('throws structured ApiError on 401 and media import failure', async () => {
    const client = createApiClient({
      baseUrl: 'https://api.postinger.id',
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
      baseUrl: 'https://api.postinger.id/',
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
    expect(calls[0]?.url).toBe('https://api.postinger.id/v1/workspaces');
    expect(calls[0]?.headers.get('Authorization')).toBe('Bearer jwt-123');
    expect(calls[0]?.headers.get('X-Workspace-Id')).toBeNull();
  });

  it('calls listPinterestBoards, listScheduledPosts, createPost, reschedulePost, and cancelPost', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const client = createApiClient({
      baseUrl: 'https://api.postinger.id',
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
                        account_name: 'Postinger Page',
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
      'GET https://api.postinger.id/v1/social-accounts/acc-1/pinterest-boards',
      'GET https://api.postinger.id/v1/posts?status=scheduled&limit=20',
      'POST https://api.postinger.id/v1/posts',
      'PATCH https://api.postinger.id/v1/posts/p-1',
      'DELETE https://api.postinger.id/v1/posts/p-1',
    ]);
  });

  it('throws ApiError with 401 when access token is missing', async () => {
    const client = createApiClient({
      baseUrl: 'https://api.postinger.id',
      getAccessToken: async () => null,
      getWorkspaceId: async () => 'ws-456',
    });

    await expect(client.listWorkspaces()).rejects.toBeInstanceOf(ApiError);
    await expect(client.listWorkspaces()).rejects.toMatchObject({ status: 401 });
  });
});
