import { describe, expect, test } from 'bun:test';
import {
  buildPostsQuery,
  buildWorkspacesQuery,
  derivePublisherHealth,
  fmt,
  fromLocalDateTimeInput,
  logSummary,
  planBadgeTone,
  POST_STATUS_OPTIONS,
  redactSensitive,
  statusLabel,
  statusTone,
  toLocalDateTimeInput,
} from './admin-helpers';

describe('admin-helpers', () => {
  test('buildPostsQuery builds clean query strings', () => {
    expect(buildPostsQuery({})).toBe('/v1/admin/posts?limit=50');
    expect(
      buildPostsQuery({ limit: 25, status: 'failed', platform: 'instagram', userId: 'u-123' }),
    ).toBe('/v1/admin/posts?limit=25&status=failed&platform=instagram&userId=u-123');
    expect(buildPostsQuery({ platform: 'tiktok' })).toBe('/v1/admin/posts?limit=100&platform=tiktok');
  });

  test('derivePublisherHealth classifies healthy, failed, pending, and error states', () => {
    expect(derivePublisherHealth(null, true, false).tone).toBe('muted');
    expect(derivePublisherHealth(null, false, true).tone).toBe('err');
    expect(
      derivePublisherHealth({
        lastPublishLog: null,
        failedTargets: 2,
        pendingDueTargets: 4,
        checkedAt: '2026-12-07T06:00:00Z',
      }),
    ).toMatchObject({ tone: 'err', failedTargets: 2, pendingDueTargets: 4 });
    expect(
      derivePublisherHealth({
        lastPublishLog: null,
        failedTargets: 0,
        pendingDueTargets: 3,
        checkedAt: '2026-12-07T06:00:00Z',
      }),
    ).toMatchObject({ tone: 'warn', pendingDueTargets: 3 });
    expect(
      derivePublisherHealth({
        lastPublishLog: { id: '1', created_at: '2026-12-07T06:00:00Z', status: 'success' },
        failedTargets: 0,
        pendingDueTargets: 0,
        checkedAt: '2026-12-07T06:00:00Z',
      }),
    ).toMatchObject({ tone: 'ok', label: 'Publisher sehat' });
  });

  test('redactSensitive masks nested sensitive keys recursively', () => {
    const out = redactSensitive({
      access_token: 'abc',
      nested: [{ refreshToken: 'xyz', ok: 1 }],
    }) as { access_token: string; nested: Array<{ refreshToken: string; ok: number }> };
    expect(out.access_token).toBe('[disembunyikan]');
    expect(out.nested[0].refreshToken).toBe('[disembunyikan]');
    expect(out.nested[0].ok).toBe(1);
  });

  test('statusTone, statusLabel, and logSummary map known values', () => {
    expect(statusTone('published')).toBe('ok');
    expect(statusTone('partial_failed')).toBe('err');
    expect(statusTone('draft')).toBe('muted');
    expect(statusTone('pending_approval')).toBe('warn');
    expect(statusLabel('failed', 'post')).toBe('Gagal');
    expect(statusLabel('draft', 'post')).toBe('Draf');
    expect(statusLabel('pending_approval', 'post')).toBe('Menunggu persetujuan');
    expect(fmt(null)).toBe('-');
    expect(POST_STATUS_OPTIONS.some((o) => o.value === 'draft')).toBe(true);
    expect(POST_STATUS_OPTIONS.some((o) => o.value === 'pending_approval')).toBe(true);
    expect(
      logSummary({
        id: 'log-1',
        created_at: '2026-12-07T06:00:00Z',
        status: 'failed',
        platform: 'youtube',
        attempt: 2,
      }),
    ).toEqual([
      ['Status', 'failed'],
      ['Platform', 'YouTube'],
      ['Percobaan', '2'],
    ]);
  });

  test('buildWorkspacesQuery, planBadgeTone, and datetime helpers handle filters and empty inputs', () => {
    expect(buildWorkspacesQuery({})).toBe('/v1/admin/workspaces?limit=50');
    expect(
      buildWorkspacesQuery({ q: '  alpha ', plan: 'pro', limit: 20, offset: 40 }),
    ).toBe('/v1/admin/workspaces?limit=20&offset=40&q=alpha&plan=pro');
    expect(planBadgeTone('pro', false)).toBe('ok');
    expect(planBadgeTone('plus', false)).toBe('warn');
    expect(planBadgeTone('standard', false)).toBe('warn');
    expect(planBadgeTone('free', false)).toBe('muted');
    expect(planBadgeTone('pro', true)).toBe('err');
    expect(toLocalDateTimeInput(null)).toBe('');
    expect(fromLocalDateTimeInput('   ')).toBeNull();
    expect(fromLocalDateTimeInput('2026-12-31T23:59')).toBe(new Date('2026-12-31T23:59').toISOString());
  });
});
