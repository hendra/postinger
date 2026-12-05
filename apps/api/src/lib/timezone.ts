import { TIMEZONES, type TimezoneId } from '@postinger/shared';

export function isSupportedTimezone(tz: string): tz is TimezoneId {
  return tz in TIMEZONES;
}

/** Convert a local datetime (YYYY-MM-DDTHH:mm[:ss]) in a supported timezone to ISO string with offset. */
export function localDateTimeToIso(local: string, tz: TimezoneId): string | null {
  const m = local.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const [, ys, mos, ds, hs, mins, ss] = m;
  const y = Number(ys), mo = Number(mos), d = Number(ds), h = Number(hs), mi = Number(mins), s = Number(ss ?? '0');
  if ([y, mo, d, h, mi, s].some((n) => !Number.isFinite(n))) return null;
  // Build a UTC date guess then adjust by actual timezone offset at that instant.
  const guessUtc = Date.UTC(y, mo - 1, d, h, mi, s);
  const offsetMinutes = getOffsetMinutes(new Date(guessUtc), tz);
  // local = utc + offset => utc = local - offset
  const actualUtcMs = Date.UTC(y, mo - 1, d, h, mi, s) - offsetMinutes * 60_000;
  const date = new Date(actualUtcMs);
  if (Number.isNaN(date.getTime())) return null;
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  const offH = String(Math.floor(abs / 60)).padStart(2, '0');
  const offM = String(abs % 60).padStart(2, '0');
  return `${ys}-${mos}-${ds}T${hs}:${mins}:${String(s).padStart(2, '0')}${sign}${offH}:${offM}`;
}

function getOffsetMinutes(date: Date, tz: string): number {
  // format date parts in target tz and compare to UTC
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  });
  const parts = dtf.formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');
  let hour = get('hour'); if (hour === 24) hour = 0;
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), hour, get('minute'), get('second'));
  return Math.round((asUtc - date.getTime()) / 60000);
}
