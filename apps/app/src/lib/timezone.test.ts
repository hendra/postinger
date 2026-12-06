import { describe, expect, it } from 'bun:test';
import {
  defaultScheduledLocal,
  datetimeLocalPlusMinutes,
  datetimeLocalToIso,
  nowDatetimeLocal,
  SCHEDULE_LEAD_MINUTES,
} from './timezone';

const FROM = new Date('2026-12-05T03:00:00.000Z');

describe('scheduled date/time defaults', () => {
  it('defaults to now + 5 minutes, never a module-load value', () => {
    expect(SCHEDULE_LEAD_MINUTES).toBe(5);
    expect(defaultScheduledLocal('Asia/Jakarta', FROM)).toBe('2026-12-05T10:05');
  });

  it('expresses the default in the selected timezone', () => {
    expect(defaultScheduledLocal('Asia/Makassar', FROM)).toBe('2026-12-05T11:05');
    expect(defaultScheduledLocal('Asia/Jayapura', FROM)).toBe('2026-12-05T12:05');
    expect(defaultScheduledLocal(undefined, FROM)).toBe('2026-12-05T10:05');
  });

  it('recomputes when called again with a later "now"', () => {
    const later = new Date(FROM.getTime() + 60 * 60 * 1000);
    expect(defaultScheduledLocal('Asia/Jakarta', later)).toBe('2026-12-05T11:05');
  });

  it('round-trips back to the same instant as now + lead time', () => {
    const local = datetimeLocalPlusMinutes('Asia/Jakarta', SCHEDULE_LEAD_MINUTES, FROM);
    expect(datetimeLocalToIso(local, 'Asia/Jakarta')).toBe('2026-12-05T03:05:00.000Z');
  });

  it('crosses midnight correctly in the target timezone', () => {
    const lateNight = new Date('2026-12-05T16:58:00.000Z'); // 23:58 WIB
    expect(datetimeLocalPlusMinutes('Asia/Jakarta', 5, lateNight)).toBe('2026-12-06T00:03');
  });

  it('nowDatetimeLocal always returns a datetime-local shaped value', () => {
    expect(nowDatetimeLocal('Asia/Jakarta')).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  });
});
