import { describe, expect, it, mock } from 'bun:test';
import { getMonthWindowInTimezone, reservePublicationQuotaSlots } from './plans';

describe('quota timezone month boundaries', () => {
  it('computes Asia/Jakarta month boundary (UTC+7)', () => {
    // 2026-03-31 17:30:00Z is 2026-04-01 00:30:00 in Jakarta
    const w = getMonthWindowInTimezone(new Date('2026-03-31T17:30:00.000Z'), 'Asia/Jakarta');
    expect(w.monthKey).toBe('2026-04');
    expect(w.monthStart).toBe('2026-03-31T17:00:00.000Z'); // 2026-04-01 00:00 WIB
    expect(w.monthEnd).toBe('2026-04-30T17:00:00.000Z');
  });

  it('computes America/New_York month boundary across DST spring-forward', () => {
    // 2026-03-01 04:30:00Z is 2026-02-28 23:30:00 EST (before spring forward) - wait, March 1 in NY?
    // 2026-03-01 04:59:59Z is 2026-02-28 23:59:59 EST. 2026-03-01 05:00:00Z is 2026-03-01 00:00:00 EST.
    const before = getMonthWindowInTimezone(new Date('2026-03-01T04:59:59.000Z'), 'America/New_York');
    expect(before.monthKey).toBe('2026-02');
    const after = getMonthWindowInTimezone(new Date('2026-03-01T05:00:00.000Z'), 'America/New_York');
    expect(after.monthKey).toBe('2026-03');
    // DST starts 2026-03-08 in US. Month start remains 2026-03-01 00:00 local (EST, UTC-5).
    expect(after.monthStart).toBe('2026-03-01T05:00:00.000Z');
    // April starts in EDT (UTC-4)
    expect(after.monthEnd).toBe('2026-04-01T04:00:00.000Z');
  });

  it('reservePublicationQuotaSlots uses local month key for monthly quota', async () => {
    const calls: any[] = [];
    const db = {
      rpc: mock(async (name: string, args: any) => {
        calls.push({ name, args });
        return { data: [{ allowed: true, current_count: 1, remaining: 99, already_applied: false }], error: null };
      }),
      from: mock(() => ({})),
    } as any;

    const res = await reservePublicationQuotaSlots(db, {
      workspaceId: 'ws1',
      planId: 'free',
      publicationCount: 1,
      now: new Date('2026-03-31T17:30:00.000Z'), // April in Jakarta
      billingAccountId: 'ba1',
      reservationKeyPrefix: 'post:p1',
      timezone: 'Asia/Jakarta',
    });
    expect(res.ok).toBe(true);
    const monthly = calls.find((c) => c.args?.p_quota_kind === 'monthly_publications');
    expect(monthly).toBeTruthy();
    expect(monthly.args.p_period_key).toBe('2026-04');
    expect(monthly.args.p_reservation_key).toContain(':monthly:2026-04');
  });
});
