import { describe, expect, it } from 'bun:test';
import {
  resolveWorkspacePlanAndTimezone,
  reserveDailyPostSlot,
  releaseDailyPostSlot,
  checkPublicationScheduleQuotas,
} from './plans';

describe('billing-account shared quota resolution', () => {
  it('resolveWorkspacePlanAndTimezone prefers billing account plan and returns billingAccountId', async () => {
    const db = {
      from: (table: string) => {
        if (table === 'workspaces') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: 'ws-1',
                    owner_user_id: 'user-1',
                    billing_account_id: 'ba-1',
                    plan: 'free',
                    plan_status: 'active',
                    trial_ends_at: null,
                    plan_expires_at: null,
                    trial_used_plans: [],
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'billing_accounts') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: 'ba-1',
                    plan: 'pro',
                    plan_status: 'active',
                    trial_ends_at: null,
                    plan_expires_at: null,
                    trial_used_plans: ['pro'],
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'profiles') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { timezone: 'Asia/Jakarta' }, error: null }),
              }),
            }),
          };
        }
        throw new Error(`unexpected table ${table}`);
      },
    } as any;

    const result = await resolveWorkspacePlanAndTimezone(db, 'ws-1');
    expect(result.planId).toBe('pro');
    expect(result.billingAccountId).toBe('ba-1');
    expect(result.timezone).toBe('Asia/Jakarta');
  });

  it('reserveDailyPostSlot uses billing-account RPC when billingAccountId is provided', async () => {
    const calls: any[] = [];
    const db = {
      rpc: async (fn: string, args: any) => {
        calls.push({ fn, args });
        return { data: [{ allowed: true, current_count: 2, remaining: 8 }], error: null };
      },
    } as any;

    const res = await reserveDailyPostSlot(db, {
      workspaceId: 'ws-1',
      planId: 'plus',
      usageDate: '2026-12-10',
      amount: 2,
      billingAccountId: 'ba-1',
    });

    expect(res.ok).toBe(true);
    expect(calls.length).toBe(1);
    expect(calls[0].fn).toBe('reserve_billing_daily_publications');
    expect(calls[0].args.p_billing_account_id).toBe('ba-1');
    expect(calls[0].args.p_amount).toBe(2);
  });

  it('releaseDailyPostSlot uses billing-account RPC when billingAccountId is provided', async () => {
    const calls: any[] = [];
    const db = {
      rpc: async (fn: string, args: any) => {
        calls.push({ fn, args });
        return { data: 1, error: null };
      },
    } as any;

    await releaseDailyPostSlot(db, {
      workspaceId: 'ws-1',
      usageDate: '2026-12-10',
      amount: 2,
      billingAccountId: 'ba-1',
    });

    expect(calls.length).toBe(1);
    expect(calls[0].fn).toBe('release_billing_daily_publications');
    expect(calls[0].args.p_billing_account_id).toBe('ba-1');
  });

  it('checkPublicationScheduleQuotas uses atomic billing RPC when billingAccountId is provided', async () => {
    const calls: any[] = [];
    const db = {
      rpc: async (fn: string, args: any) => {
        calls.push({ fn, args });
        return { data: [{ allowed: true, current_count: 1, remaining: 99 }], error: null };
      },
      from: () => { throw new Error('should not query tables'); },
    } as any;

    const res = await checkPublicationScheduleQuotas(db, {
      workspaceId: 'ws-1',
      planId: 'plus',
      publicationCount: 3,
      billingAccountId: 'ba-1',
      now: new Date('2026-12-10T00:00:00.000Z'),
    });

    expect(res.ok).toBe(true);
    expect(calls.map((c) => c.fn)).toEqual([
      'check_billing_publication_quota',
      'check_billing_publication_quota',
    ]);
    expect(calls[0].args.p_quota_kind).toBe('active_scheduled_publications');
    expect(calls[1].args.p_quota_kind).toBe('monthly_publications');
    expect(calls[1].args.p_billing_account_id).toBe('ba-1');
  });
});
