import { PLATFORM_LABELS } from '@postinger/shared';

export { PLATFORM_LABELS };

export type LogEntry = { id: string; created_at: string; [k: string]: unknown };

export const POST_STATUS_OPTIONS = [
  { value: '', label: 'Semua status' },
  { value: 'scheduled', label: 'Terjadwal' },
  { value: 'processing', label: 'Diproses' },
  { value: 'published', label: 'Terbit' },
  { value: 'partial_failed', label: 'Sebagian gagal' },
  { value: 'failed', label: 'Gagal' },
  { value: 'cancelled', label: 'Dibatalkan' },
] as const;

export const POST_STATUS_LABELS: Record<string, string> = {
  scheduled: 'Terjadwal',
  processing: 'Diproses',
  published: 'Terbit',
  partial_failed: 'Sebagian gagal',
  failed: 'Gagal',
  cancelled: 'Dibatalkan',
};

export const TARGET_STATUS_LABELS: Record<string, string> = {
  pending: 'Menunggu',
  processing: 'Diproses',
  published: 'Terbit',
  failed: 'Gagal',
  cancelled: 'Dibatalkan',
};

export function fmt(iso?: string | null): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return iso;
  }
}

export function shortId(value?: string | null): string {
  if (!value) return '-';
  return value.length > 12 ? `${value.slice(0, 8)}…` : value;
}

export function statusTone(status: string): 'ok' | 'err' | 'warn' | 'muted' {
  if (['published', 'connected', 'sent', 'success'].includes(status)) return 'ok';
  if (['failed', 'partial_failed', 'error'].includes(status)) return 'err';
  if (['scheduled', 'processing', 'pending', 'expired'].includes(status)) return 'warn';
  return 'muted';
}

export function statusLabel(status: string, kind: 'post' | 'target' | 'generic' = 'generic'): string {
  if (kind === 'post') return POST_STATUS_LABELS[status] || status;
  if (kind === 'target') return TARGET_STATUS_LABELS[status] || status;
  return POST_STATUS_LABELS[status] || TARGET_STATUS_LABELS[status] || status;
}

const SENSITIVE_KEY = /token|secret|authorization|cookie|password|signed|signature|refresh/i;

export function redactSensitive(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactSensitive);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY.test(k) ? '[disembunyikan]' : redactSensitive(v);
    }
    return out;
  }
  return value;
}

export function logSummary(log: LogEntry): Array<[string, string]> {
  const items: Array<[string, string]> = [];
  const status = typeof log.status === 'string' ? log.status : null;
  const platform = typeof log.platform === 'string' ? log.platform : null;
  const postId = typeof log.post_id === 'string' ? log.post_id : null;
  const attempt = typeof log.attempt === 'number' ? log.attempt : null;
  const error = typeof log.error_message === 'string' ? log.error_message : null;
  if (status) items.push(['Status', status]);
  if (platform) items.push(['Platform', (PLATFORM_LABELS as Record<string, string>)[platform] || platform]);
  if (postId) items.push(['Post', shortId(postId)]);
  if (attempt !== null) items.push(['Percobaan', String(attempt)]);
  if (error) items.push(['Error', error]);
  return items;
}
