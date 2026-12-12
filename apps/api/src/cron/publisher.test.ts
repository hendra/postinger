import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@postinger/db';
import { runScheduledPublisher } from './publisher';
import { TEST_ENV } from '../test/helpers';

const mockFrom = mock();
const mockRpc = mock();

type Row = Record<string, any>;

function makeDb(
  row: Row,
  captured: { updates: Row[]; logs: Row[]; rpc: Array<[string, any]>; deletedMedia?: string[] },
  claims?: Array<Array<{ id: string }>>,
  staleMedia: Row[] = [],
  hydrateError?: Error,
  confirmError?: Error,
) {
  let claimCalls = 0;
  mockRpc.mockImplementation(async (name: string, args: any) => {
    captured.rpc.push([name, args]);
    if (name === 'claim_due_targets' || name === 'claim_due_post_targets') {
      const data = claims ? (claims[claimCalls] ?? []) : [{ id: row.id }];
      claimCalls += 1;
      return { data, error: null };
    }
    if (name === 'reserve_daily_publish_slot') return { data: true, error: null };
    if (name === 'resolve_ambiguous_publish_target') return { data: true, error: null };
    if (name === 'confirm_published_target') return confirmError ? { data: null, error: confirmError } : { data: true, error: null };
    return { data: null, error: null };
  });

  mockFrom.mockImplementation((table: string) => {
    let op = 'select';
    let payload: any;
    let columns = '';
    const builder: any = {};

    for (const method of ['eq', 'neq', 'gte', 'lt', 'lte', 'in', 'is', 'or', 'order', 'limit', 'not', 'contains']) {
      builder[method] = mock(() => builder);
    }
    builder.select = mock((cols?: string) => { columns = String(cols ?? ''); return builder; });
    builder.update = mock((value: any) => { op = 'update'; payload = value; return builder; });
    builder.insert = mock((value: any) => { op = 'insert'; payload = value; return builder; });
    builder.delete = mock(() => { op = 'delete'; return builder; });
    builder.maybeSingle = mock(async () => op === 'update' && table === 'post_targets'
      ? (captured.updates.push(payload), { data: { id: row.id }, error: null })
      : result());

    function result() {
      if (table === 'post_targets') {
        if (op === 'select') return hydrateError ? { data: null, error: hydrateError } : { data: [row], error: null };
        if (op === 'update') { captured.updates.push(payload); return { data: null, error: null }; }
      }
      if (table === 'publish_logs' && op === 'insert') {
        captured.logs.push(payload);
        return { data: null, error: null };
      }
      if (table === 'posts') {
        if (columns === 'id, media_asset_ids') {
          return { data: [{ id: row.post_id, media_asset_ids: [] }], error: null };
        }
        return { data: [], error: null };
      }
      if (table === 'media_assets') {
        if (op === 'select' && columns === 'id, object_key') return { data: staleMedia, error: null };
        if (op === 'update') return { data: staleMedia[0] ?? null, error: null };
        if (op === 'delete') {
          captured.deletedMedia?.push(...staleMedia.map((media) => media.id));
          return { data: null, error: null };
        }
      }
      return { data: null, error: null };
    }

    builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve);
    return builder;
  });
}

describe('scheduled publisher relation failures', () => {
  beforeEach(() => {
    mockFrom.mockReset();
    mockRpc.mockReset();
    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation((() => ({ from: mockFrom, rpc: mockRpc })) as any);
  });

  afterEach(() => {
    mock.restore();
  });

  it('claims only the queued post through the targeted database RPC', async () => {
    const captured = { updates: [] as Row[], logs: [] as Row[], rpc: [] as Array<[string, any]> };
    makeDb({ id: 'target-queued', post_id: 'post-queued', platform: 'facebook', posts: null, social_accounts: null }, captured);

    const stats = await runScheduledPublisher(TEST_ENV, { dispatchPostId: 'post-queued', dispatchMessageId: 'queue-message-1', dispatchReceivedAt: Date.now() });

    expect(stats.claimed).toBe(1);
    expect(captured.rpc[0]).toEqual(['claim_due_post_targets', { p_post_id: 'post-queued', p_claim_token: 'queue-message-1', p_limit: 20 }]);
  });

  it('releases an unstarted claim and fails the queue run when row loading fails', async () => {
    const captured = { updates: [] as Row[], logs: [] as Row[], rpc: [] as Array<[string, any]> };
    makeDb({ id: 'target-read-failure', post_id: 'post-read-failure', locked_at: new Date().toISOString() }, captured, undefined, [], new Error('read unavailable'));

    await expect(runScheduledPublisher(TEST_ENV, { dispatchPostId: 'post-read-failure' })).rejects.toThrow('read unavailable');
    expect(captured.updates).toContainEqual(expect.objectContaining({ status: 'pending', locked_at: null }));
  });

  for (const platform of ['tiktok', 'youtube', 'threads', 'pinterest']) {
    it(`defers a claimed ${platform} target without contacting its publishing endpoint`, async () => {
      const captured = { updates: [] as Row[], logs: [] as Row[], rpc: [] as Array<[string, any]> };
      const row = {
        id: `target-${platform}`,
        post_id: `post-${platform}`,
        workspace_id: 'workspace-disabled',
        social_account_id: `account-${platform}`,
        platform,
        attempts: 0,
        platform_options: {},
        posts: { id: `post-${platform}`, caption: 'Scheduled content', media_asset_ids: [] },
        social_accounts: { id: `account-${platform}`, platform, status: 'connected', encrypted_access_token: 'still-connected' },
      };
      makeDb(row, captured);
      const fetchSpy = spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Provider publishing endpoint must not be called'));

      const stats = await runScheduledPublisher(TEST_ENV);

      expect(stats.deferred).toBe(1);
      expect(stats.published).toBe(0);
      expect(captured.updates[0]).toMatchObject({ status: 'pending', locked_at: null, last_error: expect.any(String) });
      expect(captured.logs[0]).toMatchObject({ platform, status: 'deferred' });
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  }

  it('fails a claimed target instead of abandoning it in processing when the account is missing', async () => {
    const captured = { updates: [] as Row[], logs: [] as Row[], rpc: [] as Array<[string, any]> };
    const row = {
      id: 'target-1',
      post_id: 'post-1',
      platform: 'facebook',
      attempts: 0,
      platform_options: {},
      posts: { id: 'post-1', caption: 'hello', media_asset_ids: [] },
      social_accounts: null,
    };
    makeDb(row, captured);

    const stats = await runScheduledPublisher(TEST_ENV);

    expect(stats.claimed).toBe(1);
    expect(stats.failed).toBe(1);
    expect(captured.updates).toHaveLength(1);
    expect(captured.updates[0]).toMatchObject({
      status: 'failed',
      attempts: 1,
      locked_at: null,
      next_retry_at: null,
    });
    expect(captured.updates[0].last_error).toBeTruthy();
    expect(captured.logs).toHaveLength(1);
    expect(captured.logs[0]).toMatchObject({
      post_id: 'post-1',
      post_target_id: 'target-1',
      platform: 'facebook',
      status: 'failed',
      attempt: 1,
    });
    expect(captured.logs[0].error_message).toBeTruthy();
    expect(captured.rpc).toContainEqual(['finalize_post', { p_post_id: 'post-1' }]);
  });

  it('only acts on targets returned by the atomic claim, so a concurrent run cannot double-publish', async () => {
    const captured = { updates: [] as Row[], logs: [] as Row[], rpc: [] as Array<[string, any]> };
    const row = {
      id: 'target-1',
      post_id: 'post-1',
      platform: 'facebook',
      attempts: 0,
      platform_options: {},
      posts: { id: 'post-1', caption: 'hello', media_asset_ids: [] },
      social_accounts: null,
    };
    // Simulates a cron pass and an immediate dispatch racing: only the first
    // claim (claim_due_targets ... for update skip locked) returns the target.
    makeDb(row, captured, [[{ id: row.id }], []]);

    const first = await runScheduledPublisher(TEST_ENV);
    const second = await runScheduledPublisher(TEST_ENV);

    expect(first.claimed).toBe(1);
    expect(second.claimed).toBe(0);
    expect(captured.rpc.filter(([name]) => name === 'claim_due_targets')).toHaveLength(2);
    // Exactly one terminal write and one publish log across both runs.
    expect(captured.updates).toHaveLength(1);
    expect(captured.logs).toHaveLength(1);
  });

  it('executes a claimed Facebook text target and persists published state', async () => {
    const captured = { updates: [] as Row[], logs: [] as Row[], rpc: [] as Array<[string, any]> };
    const row = {
      id: 'target-success',
      post_id: 'post-success',
      workspace_id: 'workspace-success',
      social_account_id: 'account-success',
      platform: 'facebook',
      attempts: 0,
      platform_options: {},
      posts: { id: 'post-success', caption: 'A synthetic scheduled post', media_asset_ids: [] },
      social_accounts: { id: 'account-success', platform: 'facebook', platform_account_id: 'synthetic-page', status: 'connected', encrypted_access_token: 'not-expiring', token_expires_at: null },
    };
    makeDb(row, captured);
    const fetchSpy = spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ id: 'facebook-post-123' }));

    const stats = await runScheduledPublisher(TEST_ENV);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0][0])).toContain('/synthetic-page/feed');
    expect(stats).toMatchObject({ claimed: 1, published: 1, failed: 0, deferred: 0 });
    expect(captured.rpc).toContainEqual(['confirm_published_target', expect.objectContaining({ p_target_id: 'target-success', p_external_post_id: 'facebook-post-123' })]);
    expect(captured.logs[0]).toMatchObject({ post_target_id: 'target-success', status: 'success', response_code: 200 });
    expect(captured.rpc).toContainEqual(['reserve_daily_publish_slot', expect.objectContaining({ p_social_account_id: 'account-success' })]);
    expect(captured.rpc.some(([name]) => name === 'finalize_daily_publish_slot')).toBe(false);
  });

  it('queues a durable confirmation when the provider succeeded but database confirmation failed', async () => {
    const captured = { updates: [] as Row[], logs: [] as Row[], rpc: [] as Array<[string, any]> };
    const row = {
      id: 'target-confirm-retry', post_id: 'post-confirm-retry', workspace_id: 'workspace-confirm-retry',
      social_account_id: 'account-confirm-retry', platform: 'facebook', attempts: 0,
      locked_at: new Date().toISOString(), platform_options: {},
      posts: { id: 'post-confirm-retry', caption: 'Already accepted', media_asset_ids: [] },
      social_accounts: { id: 'account-confirm-retry', platform: 'facebook', platform_account_id: 'synthetic-page', status: 'connected', encrypted_access_token: 'not-expiring', token_expires_at: null },
    };
    makeDb(row, captured, undefined, [], undefined, new Error('database unavailable'));
    spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ id: 'facebook-post-123' }));
    const send = mock(async () => undefined);

    const stats = await runScheduledPublisher({ ...TEST_ENV, PUBLISHING_QUEUE: { send } } as any);

    expect(stats.published).toBe(0);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'confirmation', targetId: 'target-confirm-retry', externalPostId: 'facebook-post-123',
    }));
  });

  it('releases the daily slot and schedules a retry after a provider rate limit rejection', async () => {
    const captured = { updates: [] as Row[], logs: [] as Row[], rpc: [] as Array<[string, any]> };
    const row = {
      id: 'target-retry',
      post_id: 'post-retry',
      workspace_id: 'workspace-retry',
      social_account_id: 'account-retry',
      platform: 'facebook',
      attempts: 0,
      platform_options: {},
      posts: { id: 'post-retry', caption: 'Retry this synthetic post', media_asset_ids: [] },
      social_accounts: { id: 'account-retry', platform: 'facebook', platform_account_id: 'synthetic-page', status: 'connected', encrypted_access_token: 'not-expiring', token_expires_at: null },
    };
    makeDb(row, captured);
    const fetchSpy = spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ error: { code: 4, message: 'Rate limit' } }, { status: 429 }));
    const before = Date.now();

    const stats = await runScheduledPublisher(TEST_ENV);

    const retry = captured.updates.find((update) => update.status === 'pending');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(stats).toMatchObject({ claimed: 1, published: 0, failed: 0 });
    expect(retry).toMatchObject({ attempts: 1, locked_at: null, last_error: expect.any(String) });
    expect(Date.parse(retry!.next_retry_at)).toBeGreaterThanOrEqual(before + 59_000);
    expect(Date.parse(retry!.next_retry_at)).toBeLessThanOrEqual(Date.now() + 61_000);
    expect(captured.rpc).toContainEqual(['release_daily_publish_slot', expect.objectContaining({ p_social_account_id: 'account-retry' })]);
    expect(captured.logs).toContainEqual(expect.objectContaining({ status: 'failed', attempt: 1, response_code: 429 }));
  });

  it('does not automatically retry an ambiguous server error from the provider', async () => {
    const captured = { updates: [] as Row[], logs: [] as Row[], rpc: [] as Array<[string, any]> };
    const row = {
      id: 'target-ambiguous',
      post_id: 'post-ambiguous',
      workspace_id: 'workspace-ambiguous',
      social_account_id: 'account-ambiguous',
      platform: 'facebook',
      attempts: 0,
      platform_options: {},
      posts: { id: 'post-ambiguous', caption: 'Ambiguous result', media_asset_ids: [] },
      social_accounts: { id: 'account-ambiguous', platform: 'facebook', platform_account_id: 'synthetic-page', status: 'connected', encrypted_access_token: 'not-expiring', token_expires_at: null },
    };
    makeDb(row, captured);
    spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ error: { code: 1, message: 'Temporary provider outage' } }, { status: 503 }));

    const stats = await runScheduledPublisher(TEST_ENV);

    expect(stats).toMatchObject({ claimed: 1, published: 0, failed: 1 });
    expect(captured.updates.find((update) => update.status === 'pending')).toBeUndefined();
    expect(captured.rpc).toContainEqual(['resolve_ambiguous_publish_target', expect.objectContaining({ p_target_id: 'target-ambiguous', p_error: expect.stringContaining('Periksa akun media sosial') })]);
    expect(captured.rpc.some(([name]) => name === 'finalize_daily_publish_slot')).toBe(false);
    expect(captured.rpc.some(([name]) => name === 'release_daily_publish_slot')).toBe(false);
  });

  it('retains abandoned media reservation when storage deletion fails, then retries it', async () => {
    const captured = { updates: [] as Row[], logs: [] as Row[], rpc: [] as Array<[string, any]>, deletedMedia: [] as string[] };
    const staleMedia = [{ id: 'stale-media', object_key: 'workspace/orphan.png' }];
    makeDb({}, captured, [[]], staleMedia);
    const fetchSpy = spyOn(globalThis, 'fetch').mockResolvedValue(new Response('storage deletion forbidden', { status: 403 }));

    await runScheduledPublisher(TEST_ENV, { maintenance: true });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(captured.deletedMedia).toHaveLength(0);
    fetchSpy.mockResolvedValue(new Response(null, { status: 204 }));

    await runScheduledPublisher(TEST_ENV, { maintenance: true });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(captured.deletedMedia).toEqual(['stale-media']);
  });

  it('reconciles an abandoned deleting reservation after the browser disconnects', async () => {
    const captured = { updates: [] as Row[], logs: [] as Row[], rpc: [] as Array<[string, any]>, deletedMedia: [] as string[] };
    makeDb({}, captured, [[]], [{ id: 'disconnect-media', object_key: 'workspace/disconnected.png', status: 'deleting' }]);
    const fetchSpy = spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));

    const stats = await runScheduledPublisher(TEST_ENV, { maintenance: true });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(captured.deletedMedia).toEqual(['disconnect-media']);
    expect(stats.cleaned).toBe(1);
  });
});
