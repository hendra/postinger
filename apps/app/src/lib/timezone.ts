import { DEFAULT_TIMEZONE, TIMEZONES, type TimezoneId } from '@postinger/shared';

export function resolveTimezone(tz?: string | null): TimezoneId {
  if (tz && tz in TIMEZONES) return tz as TimezoneId;
  return DEFAULT_TIMEZONE;
}

export function tzConfig(tz?: string | null) {
  return TIMEZONES[resolveTimezone(tz)];
}

export function formatDateTime(iso: string, tz?: string | null) {
  const zone = resolveTimezone(tz);
  try {
    return (
      new Date(iso).toLocaleString('id-ID', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: zone,
      }) + ` ${TIMEZONES[zone].label}`
    );
  } catch {
    return iso;
  }
}

export function datetimeLocalToIso(local: string, tz?: string | null): string {
  // local is "YYYY-MM-DDTHH:mm" interpreted in the selected timezone (fixed offsets, no DST).
  const zone = resolveTimezone(tz);
  const offset = TIMEZONES[zone].offset;
  return new Date(`${local}:00${offset}`).toISOString();
}

export function isoToDatetimeLocal(iso: string, tz?: string | null): string {
  const zone = resolveTimezone(tz);
  const offset = TIMEZONES[zone].offset;
  const sign = offset.startsWith('-') ? -1 : 1;
  const [hh, mm] = offset.slice(1).split(':').map(Number);
  const offsetMs = sign * (hh * 60 + mm) * 60 * 1000;
  const shifted = new Date(new Date(iso).getTime() + offsetMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}T${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`;
}

export function nowDatetimeLocal(tz?: string | null): string {
  return isoToDatetimeLocal(new Date().toISOString(), tz);
}
