import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@jadwaloka/db';
import * as publisherModule from '../cron/publisher';
import { app } from '../index';
import { ACCOUNT_ID, TEST_ENV, USER_ID, createBuilder } from '../test/helpers';

const mockGetUser = mock();
const mockFrom = mock();

const mockRunPublisher = mock(async () => ({
  claimed: 1,
  published: 1,
  failed: 0,
  deferred: 0,
  cleaned: 0,
}));

const POST_ID = '44444444-4444-4444-8444-444444444444';
const TARGET_ID = '55555555-5555-4555-8555-555555555555';

interface Captured {
  postInsert: Record<string, unknown> | null;
  targetInsert: unknown[] | null;
}

function mockPostCreation(platform: 'facebook' | 'instagram' = 'facebook'): Captured {
  const captured: Captured = { postInsert: null, targetInsert: null };
  let postsCalls = 0;

  mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
    if (table === 'profiles') {
      return createBuilder({ data: { role: 'user' }, error: null });
    }
    if (table === 'posts') {
      postsCalls += 1;
      // (No monthly quota count query; first posts call is the insert.)
      const builder = createBuilder({
        data: {
          id: POST_ID,
          user_id: USER_ID,
          caption: 'Halo',
          media_asset_ids: [],
          scheduled_at: '2026-12-10T10:00:00.000Z',
          status: 'scheduled',
        },
        error: null,
      });
      builder.insert = mock((value: Record<string, unknown>) => {
        captured.postInsert = value;
        return builder;
      });
      return builder;
    }
    if (table === 'social_accounts') {
      return createBuilder({
        data: [{ id: ACCOUNT_ID, platform, status: 'connected' }],
        error: null,
      });
    }
    if (table === 'post_targets') {
      const builder = createBuilder({
        data: [
          {
            id: TARGET_ID,
            post_id: POST_ID,
            social_account_id: ACCOUNT_ID,
            platform,
            status: 'pending',
          },
        ],
        error: null,
      });
      builder.insert = mock((value: unknown[]) => {
        captured.targetInsert = value;
        return builder;
      });
      return builder;
    }
    return createBuilder({ data: null, error: null });
  });

  return captured;
}

function postRequest(body: Record<string, unknown>) {
  return {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-jwt',
    },
    body: JSON.stringify({
      caption: 'Halo',
      scheduledAt: '2026-12-10T10:00:00.000Z',
      targetAccountIds: [ACCOUNT_ID],
      ...body,
    }),
  } satisfies RequestInit;
}

function fakeExecutionCtx() {
  const waitUntil = mock<(promise: Promise<unknown>) => void>();
  return {
    ctx: { waitUntil, passThroughOnException: mock() } as unknown as ExecutionContext,
    waitUntil,
  };
}

describe('POST /v1/posts immediate publish dispatch', () => {
  beforeEach(() => {
    mockGetUser.mockReset();
    mockFrom.mockReset();
    mockRunPublisher.mockClear();
    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation((() => ({ auth: { getUser: mockGetUser }, from: mockFrom })) as any);
    spyOn(dbModule, 'createSupabaseUser').mockImplementation((() => ({ from: mockFrom })) as any);
    spyOn(publisherModule, 'runScheduledPublisher').mockImplementation((...args: any[]) => (mockRunPublisher as any)(...args));
    mockGetUser.mockResolvedValue({
      data: { user: { id: USER_ID, email: 'user@jadwaloka.id' } },
      error: null,
    });
    mockRunPublisher.mockResolvedValue({
      claimed: 1,
      published: 1,
      failed: 0,
      deferred: 0,
      cleaned: 0,
    });
  });

  afterEach(() => {
    mock.restore();
  });

  it('dispatches the existing publisher in the background and reports success', async () => {
    const captured = mockPostCreation('facebook');
    const { ctx, waitUntil } = fakeExecutionCtx();

    const res = await app.request(
      'http://localhost/v1/posts',
      postRequest({ publishNow: true }),
      TEST_ENV,
      ctx
    );

    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      post: { id: string };
      targets: unknown[];
      dispatch: string;
    };
    expect(body.dispatch).toBe('immediate');
    expect(body.post.id).toBe(POST_ID);
    expect(body.targets).toHaveLength(1);
    expect(mockRunPublisher).toHaveBeenCalledTimes(1);
    expect(mockRunPublisher).toHaveBeenCalledWith(TEST_ENV);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    expect(captured.targetInsert).toHaveLength(1);
  });

  it('durably queues Publish Now after persistence without invoking the publisher in the request', async () => {
    mockPostCreation('facebook');
    const send = mock(async (message: unknown) => { void message; });
    const env = { ...TEST_ENV, API_PUBLIC_URL: 'https://api.jadwaloka.id', PUBLISHING_QUEUE: { send } } as any;
    const { ctx, waitUntil } = fakeExecutionCtx();

    const res = await app.request(
      'http://localhost/v1/posts',
      postRequest({ publishNow: true }),
      env,
      ctx
    );

    expect(res.status).toBe(201);
    const body = await res.json() as { dispatch: string; post: { id: string } };
    expect(body.dispatch).toBe('immediate');
    expect(body.post.id).toBe(POST_ID);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toMatchObject({ version: 1, postId: POST_ID });
    expect(mockRunPublisher).not.toHaveBeenCalled();
    expect(waitUntil).not.toHaveBeenCalled();
  });

  it('keeps the persisted immediate post recoverable when queue dispatch fails', async () => {
    const captured = mockPostCreation('facebook');
    const send = mock(async (message: unknown) => { void message; throw new Error('queue unavailable'); });
    const env = { ...TEST_ENV, API_PUBLIC_URL: 'https://api.jadwaloka.id', PUBLISHING_QUEUE: { send } } as any;

    const res = await app.request(
      'http://localhost/v1/posts',
      postRequest({ publishNow: true }),
      env,
      fakeExecutionCtx().ctx
    );

    expect(res.status).toBe(201);
    const body = await res.json() as { dispatch: string; post: { id: string } };
    expect(body.dispatch).toBe('fallback');
    expect(body.post.id).toBe(POST_ID);
    expect(captured.postInsert?.status).toBe('scheduled');
    expect(captured.targetInsert).toHaveLength(1);
    expect(mockRunPublisher).not.toHaveBeenCalled();
  });

  it('stores an immediate post as due now so the claim query can pick it up', async () => {
    const captured = mockPostCreation('facebook');
    const { ctx } = fakeExecutionCtx();
    const before = Date.now();

    const res = await app.request(
      'http://localhost/v1/posts',
      postRequest({ publishNow: true, scheduledAt: '2030-01-01T00:00:00.000Z' }),
      TEST_ENV,
      ctx
    );

    expect(res.status).toBe(201);
    const scheduledAt = new Date(String(captured.postInsert?.scheduled_at)).getTime();
    expect(Number.isNaN(scheduledAt)).toBe(false);
    expect(scheduledAt).toBeGreaterThanOrEqual(before - 1000);
    expect(scheduledAt).toBeLessThanOrEqual(Date.now() + 1000);
    expect((captured.postInsert as Record<string, unknown>).status).toBe('scheduled');
  });

  it('keeps the post and reports an honest fallback when no execution context exists', async () => {
    mockPostCreation('facebook');

    const res = await app.request(
      'http://localhost/v1/posts',
      postRequest({ publishNow: true }),
      TEST_ENV
    );

    expect(res.status).toBe(201);
    const body = (await res.json()) as { post: { id: string }; dispatch: string };
    expect(body.dispatch).toBe('fallback');
    expect(body.post.id).toBe(POST_ID);
    expect(mockRunPublisher).not.toHaveBeenCalled();
  });

  it('reports fallback when the runtime rejects background work', async () => {
    mockPostCreation('facebook');

    const ctx = {
      waitUntil: mock(() => {
        throw new Error('no background capacity');
      }),
      passThroughOnException: mock(),
    } as unknown as ExecutionContext;

    const res = await app.request(
      'http://localhost/v1/posts',
      postRequest({ publishNow: true }),
      TEST_ENV,
      ctx
    );

    expect(res.status).toBe(201);
    const body = (await res.json()) as { dispatch: string };
    // The post is persisted; the client must not claim it was published.
    expect(body.dispatch).toBe('fallback');
  });

  it('leaves scheduled posts on the cron path with the requested time', async () => {
    const captured = mockPostCreation('facebook');
    const { ctx, waitUntil } = fakeExecutionCtx();

    const res = await app.request(
      'http://localhost/v1/posts',
      postRequest({ scheduledAt: '2026-12-10T10:00:00.000Z' }),
      TEST_ENV,
      ctx
    );

    expect(res.status).toBe(201);
    const body = (await res.json()) as { dispatch: string };
    expect(body.dispatch).toBe('scheduled');
    expect(captured.postInsert?.scheduled_at).toBe('2026-12-10T10:00:00.000Z');
    expect(mockRunPublisher).not.toHaveBeenCalled();
    expect(waitUntil).not.toHaveBeenCalled();
  });
});
