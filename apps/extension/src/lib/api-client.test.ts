import { describe, expect, it } from 'bun:test';
import { ApiError, createApiClient } from './api-client';

describe('ExtensionApiClient', () => {
  it('sends Bearer token and X-Workspace-Id on workspace-scoped calls', async () => {
    const calls: Array<{ url: string; headers: Headers }> = [];
    const client = createApiClient({
      baseUrl: 'https://api.postinger.id',
      getAccessToken: async () => 'jwt-123',
      getWorkspaceId: async () => 'ws-456',
      fetchImpl: async (input, init) => {
        calls.push({ url: String(input), headers: new Headers(init?.headers) });
        return new Response(JSON.stringify({ accounts: [] }), { status: 200 });
      },
    });

    await client.listAccounts();
    expect(calls[0]?.url).toBe('https://api.postinger.id/v1/social-accounts?status=connected');
    expect(calls[0]?.headers.get('Authorization')).toBe('Bearer jwt-123');
    expect(calls[0]?.headers.get('X-Workspace-Id')).toBe('ws-456');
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
          return new Response(JSON.stringify({ items: [{ id: 'p-1' }], nextCursor: null }), { status: 200 });
        }
        if (init?.method === 'POST' && url.endsWith('/v1/posts')) {
          return new Response(JSON.stringify({ post: { id: 'p-2' }, targets: [], dispatch: 'scheduled' }), {
            status: 201,
          });
        }
        if (init?.method === 'PATCH') {
          return new Response(JSON.stringify({ post: { id: 'p-1' } }), { status: 200 });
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

    const created = await client.createPost({
      caption: 'Hello world',
      scheduledAt: '2026-12-08T09:00:00.000Z',
      targetAccountIds: ['00000000-0000-0000-0000-000000000001'],
      mediaAssetIds: [],
      platformOptions: {},
      publishNow: false,
    });
    expect(created.post.id).toBe('p-2');

    const updated = await client.reschedulePost('p-1', '2026-12-09T09:00:00.000Z');
    expect(updated.id).toBe('p-1');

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
