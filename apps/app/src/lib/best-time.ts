import type { Platform } from './types';

type Suggestion = { label: string; hour: number; minute: number; reason: string };

/**
 * Deterministic, explainable fallback recommendations for Indonesian audiences.
 * Not based on engagement analytics (not available). Uses common local activity windows.
 */
const FALLBACK: Record<Platform | 'default', Suggestion[]> = {
  instagram: [
    { label: 'Siang', hour: 12, minute: 0, reason: 'Jam istirahat siang, audiens Indonesia sering aktif.' },
    { label: 'Malam', hour: 19, minute: 0, reason: 'Setelah jam kerja, waktu santai melihat konten.' },
  ],
  tiktok: [
    { label: 'Siang', hour: 12, minute: 30, reason: 'Waktu istirahat, cocok untuk video pendek.' },
    { label: 'Malam', hour: 20, minute: 0, reason: 'Prime time hiburan malam audiens Indonesia.' },
  ],
  facebook: [
    { label: 'Pagi', hour: 9, minute: 0, reason: 'Awal hari kerja, banyak pengguna cek Facebook.' },
    { label: 'Malam', hour: 19, minute: 30, reason: 'Waktu santai setelah aktivitas harian.' },
  ],
  youtube: [
    { label: 'Sore', hour: 16, minute: 0, reason: 'Menjelang selesai aktivitas, waktu nonton video.' },
    { label: 'Malam', hour: 20, minute: 0, reason: 'Waktu utama menonton video di Indonesia.' },
  ],
  threads: [
    { label: 'Siang', hour: 12, minute: 0, reason: 'Jam istirahat siang, percakapan Threads cenderung aktif.' },
    { label: 'Malam', hour: 20, minute: 0, reason: 'Waktu santai malam audiens Indonesia.' },
  ],
  pinterest: [
    { label: 'Sore', hour: 17, minute: 0, reason: 'Waktu browsing inspirasi setelah aktivitas.' },
    { label: 'Malam', hour: 21, minute: 0, reason: 'Waktu santai untuk eksplorasi ide di Pinterest.' },
  ],
  default: [
    { label: 'Siang', hour: 12, minute: 0, reason: 'Jam istirahat siang audiens Indonesia.' },
    { label: 'Malam', hour: 19, minute: 0, reason: 'Waktu santai malam audiens Indonesia.' },
  ],
};

export interface BestTimeRecommendation {
  datetimeLocal: string; // YYYY-MM-DDTHH:mm
  reason: string;
  basis: 'fallback';
}

function pad(n: number) { return String(n).padStart(2, '0'); }

export function suggestBestTimes(params: {
  platforms: Platform[];
  timezone: string;
  now?: Date;
}): BestTimeRecommendation[] {
  const now = params.now ?? new Date();
  // pick primary platform (first selected) or default
  const primary = params.platforms[0] ?? 'default';
  const options = FALLBACK[primary] ?? FALLBACK.default;
  // build next occurrences in local timezone context: we produce local datetime strings
  // by using the user's timezone "today" as base.
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: params.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const parts = fmt.formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? '0');
  const y = get('year'); const m = get('month'); const d = get('day'); const hh = get('hour'); const mm = get('minute');
  const nowMinutes = hh * 60 + mm;

  const results: BestTimeRecommendation[] = [];
  for (const opt of options) {
    const optMinutes = opt.hour * 60 + opt.minute;
    // if time already passed today (+30 min buffer), suggest tomorrow
    let dayOffset = optMinutes <= nowMinutes + 30 ? 1 : 0;
    const base = new Date(Date.UTC(y, m - 1, d + dayOffset));
    const ymd = `${base.getUTCFullYear()}-${pad(base.getUTCMonth() + 1)}-${pad(base.getUTCDate())}`;
    results.push({
      datetimeLocal: `${ymd}T${pad(opt.hour)}:${pad(opt.minute)}`,
      reason: opt.reason,
      basis: 'fallback',
    });
  }
  return results;
}
