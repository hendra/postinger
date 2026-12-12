import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@jadwaloka/db';
import { runScheduledPublisher } from './publisher';
import { TEST_ENV } from '../test/helpers';

const mockFrom = mock();
const mockRpc = mock();

type Row = Record<string, any>;

function makeDb(
  row: Row,
  captured: { updates: Row[]; logs: Row[]; rpc: Array<[string, any]> },
  claims?: Array<Array<{ id: string }>>,
) {
  let claimCalls = 0;
  mockRpc.mockImplementation(async (name: string, args: any) => {
    captured.rpc.push([name, args]);
    if (name === 'claim_due_targets') {
      const data = claims ? (claims[claimCalls] ?? []) : [{ id: row.id }];
      claimCalls += 1;
      return { data, error: null };
    }
    if (name === 'reserve_daily_publish_slot') return { data: true, error: null };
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
    builder.maybeSingle = mock(async () => result());

    function result() {
      if (table === 'post_targets') {
        if (op === 'select') return { data: [row], error: null };
        if (op === 'update') { captured.updates.push(payload); return { data: null, error: null }; }
      }
      if (table === 'publish_logs' && op === 'insert') {
        captured.logs.push(payload);
        return { data: null, error: null };
      }
      if (table === 'posts') {
        if (columns === 'id, media_asset_ids') return { data: [{ id: row.post_id, media_asset_ids: [] }], error: null };
        return { data: [], error: null };
      }
      return { data: null, error: null };
    }

    builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve);
    return builder;
  });
}

describe('publisher observability capture', () => {
  beforeEach(() => {
    mockFrom.mockReset();
    mockRpc.mockReset();
    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation((() => ({ from: mockFrom, rpc: mockRpc })) as any);
  });

  afterEach(() => {
    mock.restore();
  });

  it('captures terminal missing-relation failures with context', async () => {
    const captured = { updates: [] as Row[], logs: [] as Row[], rpc: [] as Array<[string, any]> };
    const row = {
      id: 'target-1',
      post_id: 'post-1',
      workspace_id: 'ws-1',
      social_account_id: 'acct-1',
      platform: 'facebook',
      attempts: 0,
      platform_options: {},
      posts: null,
      social_accounts: null,
    };
    makeDb(row, captured);
    const captureException = mock(() => undefined);
    const obs = {
      captureException,
      debug: mock(() => undefined),
      info: mock(() => undefined),
      warn: mock(() => undefined),
      error: mock(() => undefined),
      flush: mock(async () => undefined),
      withWaitUntil: mock(function (this: any) { return this; }),
    } as any;

    const stats = await runScheduledPublisher(TEST_ENV, { observability: obs });

    expect(stats.failed).toBe(1);
    expect(captureException).toHaveBeenCalledTimes(1);
    const [err, context] = captureException.mock.calls[0] as any[];
    expect(String(err?.message ?? err)).toContain('missing post or social account relation');
    expect(context).toMatchObject({
      operation: 'publisher.resolve_target',
      platform: 'facebook',
      postId: 'post-1',
      postTargetId: 'target-1',
      workspaceId: 'ws-1',
      errorCategory: 'unknown',
      retryable: false,
    });
  });

  it('continues terminal publisher handling when the PostHog adapter throws synchronously', async () => {
    const captured = { updates: [] as Row[], logs: [] as Row[], rpc: [] as Array<[string, any]> };
    const row = {
      id: 'target-posthog-down',
      post_id: 'post-posthog-down',
      workspace_id: 'ws-posthog-down',
      social_account_id: 'acct-posthog-down',
      platform: 'facebook',
      attempts: 0,
      posts: null,
      social_accounts: null,
    };
    makeDb(row, captured);
    const obs = {
      captureException: mock(() => { throw new Error('PostHog unavailable'); }),
      debug: mock(), info: mock(), warn: mock(), error: mock(),
      flush: mock(async () => undefined),
      withWaitUntil: mock(function (this: any) { return this; }),
    } as any;

    const stats = await runScheduledPublisher(TEST_ENV, { observability: obs });

    expect(stats.failed).toBe(1);
    expect(captured.updates).toHaveLength(1);
    expect(captured.updates[0]).toMatchObject({ status: 'failed', attempts: 1 });
  });

  it('does not capture non-actionable deferred platform-unavailable targets', async () => {
    const captured = { updates: [] as Row[], logs: [] as Row[], rpc: [] as Array<[string, any]> };
    const row = {
      id: 'target-2',
      post_id: 'post-2',
      workspace_id: 'ws-1',
      social_account_id: 'acct-2',
      platform: 'pinterest',
      attempts: 0,
      platform_options: {},
      posts: { id: 'post-2', caption: 'Scheduled content', media_asset_ids: [] },
      social_accounts: { id: 'acct-2', platform: 'pinterest', status: 'connected', encrypted_access_token: 'x' },
    };
    makeDb(row, captured);
    const captureException = mock(() => undefined);
    const obs = { captureException, debug: mock(), info: mock(), warn: mock(), error: mock(), flush: mock(async () => undefined), withWaitUntil: mock(function (this: any) { return this; }) } as any;
    const fetchSpy = spyOn(globalThis, 'fetch').mockRejectedValue(new Error('should not call provider'));

    const stats = await runScheduledPublisher(TEST_ENV, { observability: obs });

    expect(stats.deferred).toBe(1);
    expect(captureException).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
