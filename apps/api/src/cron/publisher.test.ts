import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@postinger/db';
import { runScheduledPublisher } from './publisher';
import { TEST_ENV } from '../test/helpers';

const mockFrom = mock();
const mockRpc = mock();

type Row = Record<string, any>;

function makeDb(row: Row, captured: { updates: Row[]; logs: Row[]; rpc: Array<[string, any]> }, claims?: Array<Array<{ id: string }>>) {
  let claimCalls = 0;
  mockRpc.mockImplementation(async (name: string, args: any) => {
    captured.rpc.push([name, args]);
    if (name === 'claim_due_targets') {
      const data = claims ? (claims[claimCalls] ?? []) : [{ id: row.id }];
      claimCalls += 1;
      return { data, error: null };
    }
    return { data: null, error: null };
  });

  mockFrom.mockImplementation((table: string) => {
    let op = 'select';
    let payload: any;
    let columns = '';
    const builder: any = {};

    for (const method of ['eq', 'neq', 'gte', 'lt', 'lte', 'in', 'is', 'or', 'order', 'limit', 'not']) {
      builder[method] = mock(() => builder);
    }
    builder.select = mock((cols?: string) => { op = 'select'; columns = String(cols ?? ''); return builder; });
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
        if (columns === 'id, media_asset_ids') {
          return { data: [{ id: row.post_id, media_asset_ids: [] }], error: null };
        }
        return { data: [], error: null };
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
});
