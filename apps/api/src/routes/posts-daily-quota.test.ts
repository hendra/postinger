import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@postinger/db';
import * as tigrisModule from '../lib/tigris';
import * as rateLimitModule from '../lib/rate-limit';
import * as publisherModule from '../cron/publisher';
import { MESSAGES_ID, type PlanId } from '@postinger/shared';
import { app } from '../index';
import { TEST_ENV, USER_ID, createBuilder } from '../test/helpers';

const mockGetUser = mock();
const mockFrom = mock();
const mockRpc = mock();
const auth = { Authorization: 'Bearer jwt', 'Content-Type': 'application/json' };
const ACC = '22222222-2222-4222-8222-222222222222';
const POST_ID = '44444444-4444-4444-8444-444444444444';
const WS_ID = 'ws-quota-test';

describe('posts daily quota enforcement & slot release', () => {
  let dailyCounts: Map<string, number>;
  let currentPlan: PlanId;
  let currentTimezone: string;
  let scheduledPostStore: Record<string, any>;
  let auditInserts: Array<Record<string, any>>;

  beforeEach(() => {
    mockGetUser.mockReset();
    mockFrom.mockReset();
    mockRpc.mockReset();

    dailyCounts = new Map<string, number>();
    currentPlan = 'free';
    currentTimezone = 'Asia/Jakarta';
    auditInserts = [];
    scheduledPostStore = {
      id: POST_ID,
      user_id: USER_ID,
      workspace_id: WS_ID,
      status: 'scheduled',
      caption: 'Existing scheduled post',
      scheduled_at: '2026-12-20T09:00:00+07:00',
      daily_quota_usage_date: '2026-12-20',
      media_asset_ids: [],
      platform_options: {},
      created_at: '2026-12-07T00:00:00Z',
      updated_at: '2026-12-07T00:00:00Z',
    };

    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation((() => ({
      auth: { getUser: mockGetUser },
      from: mockFrom,
      rpc: mockRpc,
    })) as any);
    spyOn(dbModule, 'createSupabaseUser').mockImplementation((() => ({
      from: mockFrom,
      rpc: mockRpc,
    })) as any);
    spyOn(tigrisModule, 'headTigrisObject').mockImplementation(async () => true);
    spyOn(rateLimitModule, 'checkRateLimit').mockImplementation((_key, limit) => ({
      ok: true,
      remaining: limit,
      resetAt: Date.now() + 60_000,
    }));
    spyOn(publisherModule, 'runScheduledPublisher').mockImplementation(async () => ({
      processed: 0,
      published: 0,
      failed: 0,
      skipped: 0,
    }) as any);

    mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID, email: 'u@test.id' } }, error: null });

    mockRpc.mockImplementation(async (fn: string, params: Record<string, any>) => {
      const key = `${params.p_workspace_id}:${params.p_usage_date}`;
      if (fn === 'reserve_workspace_daily_post') {
        const current = dailyCounts.get(key) ?? 0;
        const limit = params.p_limit as number | null;
        if (limit !== null && current >= limit) {
          return { data: [{ allowed: false, current_count: current }], error: null };
        }
        const next = current + 1;
        dailyCounts.set(key, next);
        return { data: [{ allowed: true, current_count: next }], error: null };
      }
      if (fn === 'release_workspace_daily_post') {
        const current = dailyCounts.get(key) ?? 0;
        const next = Math.max(0, current - 1);
        dailyCounts.set(key, next);
        return { data: next, error: null };
      }
      if (fn === 'increment_monthly_api_quota') {
        return {
          data: [{ allowed: true, current_count: 1, remaining: 999, reset_at: '2027-01-01T00:00:00Z' }],
          error: null,
        };
      }
      return { data: null, error: null };
    });

    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') {
        return createBuilder({
          data: { id: USER_ID, role: 'user', timezone: currentTimezone },
          error: null,
        });
      }
      if (table === 'workspace_members') {
        return createBuilder({
          data: {
            role: 'owner',
            workspace_id: WS_ID,
            workspaces: {
              id: WS_ID,
              name: 'Quota WS',
              is_personal: true,
              plan: currentPlan,
              plan_status: 'active',
              created_at: '2026-01-01T00:00:00Z',
            },
          },
          error: null,
        });
      }
      if (table === 'workspaces') {
        return createBuilder({
          data: {
            id: WS_ID,
            name: 'Quota WS',
            owner_user_id: USER_ID,
            is_personal: true,
            plan: currentPlan,
            plan_status: 'active',
          },
          error: null,
        });
      }
      if (table === 'social_accounts') {
        return createBuilder({
          data: [{ id: ACC, platform: 'facebook', status: 'connected' }],
          error: null,
        });
      }
      if (table === 'posts') {
        return createBuilder({
          data: scheduledPostStore,
          error: null,
          count: 0,
        });
      }
      if (table === 'post_targets') {
        return createBuilder({
          data: [
            {
              id: 't1',
              post_id: POST_ID,
              social_account_id: ACC,
              platform: 'facebook',
              status: 'pending',
              platform_options: {},
              created_at: '',
            },
          ],
          error: null,
        });
      }
      if (table === 'workspace_agent_tokens') {
        const b: any = createBuilder({ data: null, error: null });
        b.maybeSingle = mock().mockResolvedValue({
          data: {
            id: 'tok-quota-1',
            workspace_id: WS_ID,
            created_by: USER_ID,
            scopes: ['read', 'draft', 'schedule'],
            expires_at: null,
            revoked_at: null,
          },
          error: null,
        });
        b.update = mock(() => b);
        b.eq = mock(() => b);
        b.then = (resolve: any) => Promise.resolve({ data: null, error: null }).then(resolve);
        return b;
      }
      if (table === 'workspace_audit_logs') {
        const b: any = createBuilder({ data: null, error: null });
        b.insert = mock((payload: Record<string, any>) => {
          auditInserts.push(payload);
          return b;
        });
        return b;
      }
      return createBuilder({ data: null, error: null });
    });
  });

  afterEach(() => {
    mock.restore();
  });

  it('free workspace: allows 10th scheduled post for a date and rejects 11th with 429 QUOTA_EXCEEDED', async () => {
    const scheduledAt = '2026-12-20T09:00:00+07:00';

    for (let i = 1; i <= 10; i++) {
      const res = await app.request(
        'http://localhost/v1/posts',
        {
          method: 'POST',
          headers: auth,
          body: JSON.stringify({
            caption: `Scheduled post ${i}`,
            scheduledAt,
            targetAccountIds: [ACC],
          }),
        },
        TEST_ENV
      );
      expect(res.status).toBe(201);
    }

    expect(dailyCounts.get(`${WS_ID}:2026-12-20`)).toBe(10);

    const res16 = await app.request(
      'http://localhost/v1/posts',
      {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({
          caption: 'Scheduled post 11',
          scheduledAt,
          targetAccountIds: [ACC],
        }),
      },
      TEST_ENV
    );
    expect(res16.status).toBe(429);
    const body16 = (await res16.json()) as any;
    expect(body16.code).toBe('QUOTA_EXCEEDED');
    expect(body16.error).toBe(MESSAGES_ID.QUOTA_POSTS_DAILY_EXCEEDED);
  });

  it('free workspace: instant publish (publishNow: true) consumes a slot for today in workspace timezone and rejects at 16th', async () => {
    // Pre-fill 14 slots for today in Asia/Jakarta
    const nowParts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const todayJakarta = `${nowParts.find((p) => p.type === 'year')?.value}-${nowParts.find((p) => p.type === 'month')?.value}-${nowParts.find((p) => p.type === 'day')?.value}`;
    dailyCounts.set(`${WS_ID}:${todayJakarta}`, 9);

    const res15 = await app.request(
      'http://localhost/v1/posts',
      {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({
          caption: 'Instant post 10',
          scheduledAt: new Date().toISOString(),
          targetAccountIds: [ACC],
          publishNow: true,
        }),
      },
      TEST_ENV
    );
    expect(res15.status).toBe(201);
    expect(dailyCounts.get(`${WS_ID}:${todayJakarta}`)).toBe(10);

    const res16 = await app.request(
      'http://localhost/v1/posts',
      {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({
          caption: 'Instant post 11',
          scheduledAt: new Date().toISOString(),
          targetAccountIds: [ACC],
          publishNow: true,
        }),
      },
      TEST_ENV
    );
    expect(res16.status).toBe(429);
    const body16 = (await res16.json()) as any;
    expect(body16.code).toBe('QUOTA_EXCEEDED');
  });

  it('free workspace: creating a draft does NOT consume a slot even when daily quota is full', async () => {
    dailyCounts.set(`${WS_ID}:2026-12-20`, 10);

    const res = await app.request(
      'http://localhost/v1/posts',
      {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({
          caption: 'Draft post',
          status: 'draft',
          scheduledAt: '2026-12-20T09:00:00+07:00',
          targetAccountIds: [ACC],
        }),
      },
      TEST_ENV
    );
    expect(res.status).toBe(201);
    expect(dailyCounts.get(`${WS_ID}:2026-12-20`)).toBe(10);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('free workspace: approving a pending_approval post reserves a slot and rejects at 11th', async () => {
    scheduledPostStore.status = 'pending_approval';
    scheduledPostStore.scheduled_at = '2026-12-21T10:00:00+07:00';
    dailyCounts.set(`${WS_ID}:2026-12-21`, 9);

    const res10 = await app.request(
      `http://localhost/v1/posts/${POST_ID}/approve`,
      {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({}),
      },
      TEST_ENV
    );
    expect(res10.status).toBe(200);
    expect(dailyCounts.get(`${WS_ID}:2026-12-21`)).toBe(10);

    scheduledPostStore.status = 'pending_approval';
    scheduledPostStore.scheduled_at = '2026-12-21T10:00:00+07:00';
    const res11 = await app.request(
      `http://localhost/v1/posts/${POST_ID}/approve`,
      {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({}),
      },
      TEST_ENV
    );
    expect(res11.status).toBe(429);
    const body11 = (await res11.json()) as any;
    expect(body11.code).toBe('QUOTA_EXCEEDED');
  });

  it('free workspace: cancelling a scheduled post frees a slot so a new post for that date succeeds', async () => {
    const scheduledAt = '2026-12-20T09:00:00+07:00';
    dailyCounts.set(`${WS_ID}:2026-12-20`, 10);
    scheduledPostStore.status = 'scheduled';
    scheduledPostStore.scheduled_at = scheduledAt;

    const cancelRes = await app.request(
      `http://localhost/v1/posts/${POST_ID}`,
      {
        method: 'DELETE',
        headers: auth,
      },
      TEST_ENV
    );
    expect(cancelRes.status).toBe(200);
    expect(dailyCounts.get(`${WS_ID}:2026-12-20`)).toBe(9);

    const createRes = await app.request(
      'http://localhost/v1/posts',
      {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({
          caption: 'Replacement post',
          scheduledAt,
          targetAccountIds: [ACC],
        }),
      },
      TEST_ENV
    );
    expect(createRes.status).toBe(201);
    expect(dailyCounts.get(`${WS_ID}:2026-12-20`)).toBe(10);
  });

  it('does not release another post slot when cancelling a paid-plan post after downgrade', async () => {
    dailyCounts.set(`${WS_ID}:2026-12-20`, 15);
    scheduledPostStore.daily_quota_usage_date = null;
    const res = await app.request(`http://localhost/v1/posts/${POST_ID}`, { method: 'DELETE', headers: auth }, TEST_ENV);
    expect(res.status).toBe(200);
    expect(dailyCounts.get(`${WS_ID}:2026-12-20`)).toBe(15);
  });

  it('does not release another post slot when rescheduling a paid-plan post after downgrade', async () => {
    dailyCounts.set(`${WS_ID}:2026-12-20`, 15);
    scheduledPostStore.daily_quota_usage_date = null;
    const res = await app.request(`http://localhost/v1/posts/${POST_ID}`, {
      method: 'PATCH',
      headers: auth,
      body: JSON.stringify({ scheduledAt: '2026-12-22T09:00:00+07:00' }),
    }, TEST_ENV);
    expect(res.status).toBe(200);
    expect(dailyCounts.get(`${WS_ID}:2026-12-20`)).toBe(15);
    expect(dailyCounts.get(`${WS_ID}:2026-12-22`)).toBe(1);
  });

  it('free workspace: rescheduling a scheduled post to another date moves the slot; same date does not double-charge', async () => {
    scheduledPostStore.status = 'scheduled';
    scheduledPostStore.scheduled_at = '2026-12-20T09:00:00+07:00';
    dailyCounts.set(`${WS_ID}:2026-12-20`, 5);
    dailyCounts.set(`${WS_ID}:2026-12-22`, 2);

    // Reschedule to same date (different hour) -> no change
    const sameDateRes = await app.request(
      `http://localhost/v1/posts/${POST_ID}`,
      {
        method: 'PATCH',
        headers: auth,
        body: JSON.stringify({
          scheduledAt: '2026-12-20T18:00:00+07:00',
        }),
      },
      TEST_ENV
    );
    expect(sameDateRes.status).toBe(200);
    expect(dailyCounts.get(`${WS_ID}:2026-12-20`)).toBe(5);

    // Reschedule to 2026-12-22 -> releases 2026-12-20 and reserves 2026-12-22
    const moveRes = await app.request(
      `http://localhost/v1/posts/${POST_ID}`,
      {
        method: 'PATCH',
        headers: auth,
        body: JSON.stringify({
          scheduledAt: '2026-12-22T09:00:00+07:00',
        }),
      },
      TEST_ENV
    );
    expect(moveRes.status).toBe(200);
    expect(dailyCounts.get(`${WS_ID}:2026-12-20`)).toBe(4);
    expect(dailyCounts.get(`${WS_ID}:2026-12-22`)).toBe(3);

    // Reschedule to a full date (15/15) -> 429 and does NOT release old date
    dailyCounts.set(`${WS_ID}:2026-12-23`, 15);
    scheduledPostStore.scheduled_at = '2026-12-22T09:00:00+07:00';
    const fullRes = await app.request(
      `http://localhost/v1/posts/${POST_ID}`,
      {
        method: 'PATCH',
        headers: auth,
        body: JSON.stringify({
          scheduledAt: '2026-12-23T09:00:00+07:00',
        }),
      },
      TEST_ENV
    );
    expect(fullRes.status).toBe(429);
    const fullBody = (await fullRes.json()) as any;
    expect(fullBody.code).toBe('QUOTA_EXCEEDED');
    expect(dailyCounts.get(`${WS_ID}:2026-12-22`)).toBe(3);
    expect(dailyCounts.get(`${WS_ID}:2026-12-23`)).toBe(15);
  });

  it('plus and pro workspaces: >15 posts/day succeeds (higher daily caps)', async () => {
    for (const plan of ['plus', 'pro'] as const) {
      currentPlan = plan;
      mockRpc.mockClear();

      for (let i = 1; i <= 17; i++) {
        const res = await app.request(
          'http://localhost/v1/posts',
          {
            method: 'POST',
            headers: auth,
            body: JSON.stringify({
              caption: `${plan} post ${i}`,
              scheduledAt: '2026-12-20T09:00:00+07:00',
              targetAccountIds: [ACC],
            }),
          },
          TEST_ENV
        );
        expect(res.status).toBe(201);
      }

      // Plus/Pro now have daily publication caps (100/300), so reservation is enforced.
      expect(mockRpc).toHaveBeenCalled();
    }
  });

  it('MCP tools/call schedule_post returns quota error message (not INTERNAL_ERROR) when Free 15/day limit is reached', async () => {
    dailyCounts.set(`${WS_ID}:2026-12-21`, 15);
    scheduledPostStore.status = 'scheduled';
    scheduledPostStore.scheduled_at = '2026-12-20T09:00:00+07:00';

    const res = await app.request(
      'http://localhost/v1/mcp',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer pst_abcdefghijklmnopqrstuvwxyzABCDEFGH123456',
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 99,
          method: 'tools/call',
          params: {
            name: 'schedule_post',
            arguments: {
              postId: POST_ID,
              scheduledAt: '2026-12-21T09:00:00+07:00',
            },
          },
        }),
      },
      TEST_ENV
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.result?.isError).toBe(true);
    expect(body.result?.content?.[0]?.text).toBe(MESSAGES_ID.QUOTA_POSTS_DAILY_EXCEEDED);
    expect(body.result?.content?.[0]?.text).not.toBe(MESSAGES_ID.INTERNAL_ERROR);
    expect(auditInserts.some((a) => a.action === 'mcp.schedule_post' && a.error_category === 'quota_exceeded')).toBe(true);
  });
});
