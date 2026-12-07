export type Stats = {
  total_users?: number;
  total_posts?: number;
  draft_posts?: number;
  pending_approval_posts?: number;
  scheduled_posts?: number;
  published_posts?: number;
  failed_posts?: number;
  total_social_accounts?: number;
  total_subscribers?: number;
  emails_sent_30d?: number;
};

export type AdminUser = {
  id: string;
  email: string;
  full_name: string | null;
  role: string;
  created_at: string;
};

export type PostTarget = {
  id: string;
  platform: string;
  status: string;
  attempts: number;
  last_error: string | null;
  social_accounts?: {
    id?: string;
    platform?: string;
    account_name: string | null;
    platform_account_id: string;
    avatar_url?: string | null;
    status?: string | null;
  } | null;
};

export type AdminPost = {
  id: string;
  user_id: string;
  caption: string;
  scheduled_at: string | null;
  status: string;
  created_at: string;
  finalized_at: string | null;
  post_targets: PostTarget[];
};

export type AdminLog = {
  id: string;
  created_at: string;
  [k: string]: unknown;
};

export type PublisherStatusResponse = {
  lastPublishLog: {
    id: string;
    created_at: string;
    status?: string | null;
    platform?: string | null;
    post_id?: string | null;
    post_target_id?: string | null;
    attempt?: number | null;
    error_message?: string | null;
  } | null;
  failedTargets: number;
  pendingDueTargets: number;
  checkedAt: string;
};

export type Tone = 'ok' | 'err' | 'warn' | 'muted';

export type PublisherHealth = {
  tone: Tone;
  label: string;
  detail: string;
  failedTargets: number;
  pendingDueTargets: number;
  lastRunAt: string | null;
};

export const POST_STATUS_OPTIONS = [
  { value: '', label: 'Semua' },
  { value: 'failed_any', label: 'Gagal / parsial' },
  { value: 'draft', label: 'Draf' },
  { value: 'pending_approval', label: 'Menunggu persetujuan' },
  { value: 'scheduled', label: 'Terjadwal' },
  { value: 'processing', label: 'Diproses' },
  { value: 'published', label: 'Terbit' },
  { value: 'cancelled', label: 'Dibatalkan' },
] as const;

export const POST_STATUS_LABELS: Record<string, string> = {
  draft: 'Draf',
  pending_approval: 'Menunggu persetujuan',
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

export const PLATFORM_LABELS: Record<string, string> = {
  youtube: 'YouTube',
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
};

export const FREE_TIER_LIMITS = [
  { platform: 'youtube', label: 'YouTube', maxAccounts: '3', dailyLimit: '2 / hari', monthlySchedule: 'Tanpa batas' },
  { platform: 'instagram', label: 'Instagram', maxAccounts: '3', dailyLimit: '5 / hari', monthlySchedule: 'Tanpa batas' },
  { platform: 'facebook', label: 'Facebook', maxAccounts: '3', dailyLimit: '5 / hari', monthlySchedule: 'Tanpa batas' },
  { platform: 'tiktok', label: 'TikTok', maxAccounts: '3', dailyLimit: '3 / hari', monthlySchedule: 'Tanpa batas' },
] as const;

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

export function statusTone(status: string): Tone {
  if (['published', 'connected', 'sent', 'success'].includes(status)) return 'ok';
  if (['failed', 'partial_failed', 'error'].includes(status)) return 'err';
  if (['pending_approval', 'scheduled', 'processing', 'pending', 'expired'].includes(status)) return 'warn';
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

export function logSummary(log: AdminLog): Array<[string, string]> {
  const items: Array<[string, string]> = [];
  const status = typeof log.status === 'string' ? log.status : null;
  const platform = typeof log.platform === 'string' ? log.platform : null;
  const postId = typeof log.post_id === 'string' ? log.post_id : null;
  const attempt = typeof log.attempt === 'number' ? log.attempt : null;
  const error = typeof log.error_message === 'string' ? log.error_message : null;
  if (status) items.push(['Status', status]);
  if (platform) items.push(['Platform', PLATFORM_LABELS[platform] || platform]);
  if (postId) items.push(['Post', shortId(postId)]);
  if (attempt !== null) items.push(['Percobaan', String(attempt)]);
  if (error) items.push(['Error', error]);
  return items;
}

export function derivePublisherHealth(
  data?: PublisherStatusResponse | null,
  isLoading = false,
  hasError = false,
): PublisherHealth {
  if (hasError) {
    return {
      tone: 'err',
      label: 'Status publisher gagal dimuat',
      detail: 'Periksa koneksi API',
      failedTargets: 0,
      pendingDueTargets: 0,
      lastRunAt: null,
    };
  }
  if (isLoading && !data) {
    return {
      tone: 'muted',
      label: 'Memeriksa publisher…',
      detail: 'Memuat status worker',
      failedTargets: 0,
      pendingDueTargets: 0,
      lastRunAt: null,
    };
  }
  const failedTargets = data?.failedTargets ?? 0;
  const pendingDueTargets = data?.pendingDueTargets ?? 0;
  const lastRunAt = data?.lastPublishLog?.created_at ?? null;
  const lastRunLabel = lastRunAt ? `Terakhir ${fmt(lastRunAt)}` : 'Belum ada log publish';

  if (failedTargets > 0) {
    return {
      tone: 'err',
      label: `${failedTargets} target gagal`,
      detail: pendingDueTargets > 0 ? `${pendingDueTargets} antrean tertunda • ${lastRunLabel}` : lastRunLabel,
      failedTargets,
      pendingDueTargets,
      lastRunAt,
    };
  }
  if (pendingDueTargets > 0) {
    return {
      tone: 'warn',
      label: `${pendingDueTargets} antrean tertunda`,
      detail: lastRunLabel,
      failedTargets,
      pendingDueTargets,
      lastRunAt,
    };
  }
  return {
    tone: 'ok',
    label: 'Publisher sehat',
    detail: lastRunLabel,
    failedTargets,
    pendingDueTargets,
    lastRunAt,
  };
}

export function buildPostsQuery(opts: {
  limit?: number;
  status?: string;
  platform?: string;
  userId?: string;
}): string {
  const effectiveLimit = opts.limit ?? (opts.platform ? 100 : 50);
  const params = new URLSearchParams();
  params.set('limit', String(effectiveLimit));
  if (opts.status && opts.status !== 'failed_any') params.set('status', opts.status);
  if (opts.platform) params.set('platform', opts.platform);
  if (opts.userId) params.set('userId', opts.userId);
  return `/v1/admin/posts?${params.toString()}`;
}
