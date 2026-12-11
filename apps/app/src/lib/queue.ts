import { defaultScheduledLocal, formatDateTime, isoToDatetimeLocal } from './timezone';
import type { Post, PostTarget, WorkspaceRole } from './types';

export type QueueFilter =
  | 'all'
  | 'draft'
  | 'pending_approval'
  | 'scheduled'
  | 'processing'
  | 'published'
  | 'failed'
  | 'cancelled';

export const QUEUE_FILTERS: Array<{ id: QueueFilter; label: string }> = [
  { id: 'all', label: 'Semua' },
  { id: 'draft', label: 'Draf' },
  { id: 'pending_approval', label: 'Menunggu Persetujuan' },
  { id: 'scheduled', label: 'Terjadwal' },
  { id: 'processing', label: 'Diproses' },
  { id: 'published', label: 'Terbit' },
  { id: 'failed', label: 'Gagal' },
  { id: 'cancelled', label: 'Dibatalkan' },
];

export const FILTER_STATUS_PARAM: Partial<Record<QueueFilter, string>> = {
  draft: 'draft',
  pending_approval: 'pending_approval',
  scheduled: 'scheduled',
  processing: 'processing',
  published: 'published',
  failed: 'failed,partial_failed',
  cancelled: 'cancelled',
};

export function parseQueueFilter(raw: string | null | undefined): QueueFilter {
  const valid = QUEUE_FILTERS.find((f) => f.id === raw);
  return valid ? valid.id : 'all';
}

export const POST_STATUS: Record<Post['status'], { label: string; tone: 'warn' | 'ok' | 'err' | 'muted' }> = {
  draft: { label: 'Draf', tone: 'muted' },
  pending_approval: { label: 'Menunggu Persetujuan', tone: 'warn' },
  scheduled: { label: 'Terjadwal', tone: 'warn' },
  processing: { label: 'Diproses', tone: 'warn' },
  published: { label: 'Terbit', tone: 'ok' },
  partial_failed: { label: 'Sebagian gagal', tone: 'err' },
  failed: { label: 'Gagal', tone: 'err' },
  cancelled: { label: 'Dibatalkan', tone: 'muted' },
};

export const TARGET_STATUS: Record<PostTarget['status'], { label: string; tone: 'warn' | 'ok' | 'err' | 'muted' }> = {
  pending: { label: 'Menunggu', tone: 'muted' },
  processing: { label: 'Diproses', tone: 'warn' },
  published: { label: 'Terbit', tone: 'ok' },
  failed: { label: 'Gagal', tone: 'err' },
  cancelled: { label: 'Dibatalkan', tone: 'muted' },
  paused: { label: 'Dijeda', tone: 'warn' },
};

export function postMatchesFilter(post: Post, filter: QueueFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'published') return post.status === 'published';
  if (filter === 'failed') return post.status === 'failed' || post.status === 'partial_failed';
  if (filter === 'cancelled') return post.status === 'cancelled';
  return post.status === filter;
}

export function filterPosts(posts: readonly Post[], filter: QueueFilter): Post[] {
  return posts.filter((post) => postMatchesFilter(post, filter));
}

/** Counts are derived only from the loaded items passed in. */
export function summarizePosts(posts: readonly Post[]) {
  return {
    total: posts.length,
    draft: posts.filter((p) => p.status === 'draft').length,
    pending_approval: posts.filter((p) => p.status === 'pending_approval').length,
    scheduled: posts.filter((p) => p.status === 'scheduled').length,
    processing: posts.filter((p) => p.status === 'processing').length,
    published: posts.filter((p) => p.status === 'published').length,
    failed: posts.filter((p) => p.status === 'failed' || p.status === 'partial_failed').length,
    cancelled: posts.filter((p) => p.status === 'cancelled').length,
  };
}

export function isWorkspaceApprover(role?: WorkspaceRole | null): boolean {
  return role === 'owner' || role === 'admin';
}

function isPostAuthor(
  post: Pick<Post, 'user_id'>,
  currentUserId?: string | null
): boolean {
  return Boolean(currentUserId && post.user_id && post.user_id === currentUserId);
}

export function canCancelPost(
  post: Pick<Post, 'status'>,
  role: WorkspaceRole | null = 'owner'
): boolean {
  if (!isWorkspaceApprover(role)) return false;
  return post.status === 'scheduled' || post.status === 'processing';
}

export function canDeletePost(
  post: Pick<Post, 'status' | 'user_id'>,
  role?: WorkspaceRole | null,
  currentUserId?: string | null
): boolean {
  if (post.status !== 'draft' && post.status !== 'pending_approval') return false;
  return isWorkspaceApprover(role) || isPostAuthor(post, currentUserId);
}

export function canEditPost(
  post: Pick<Post, 'status' | 'user_id'>,
  role?: WorkspaceRole | null,
  currentUserId?: string | null
): boolean {
  if (post.status === 'draft') {
    return isWorkspaceApprover(role) || isPostAuthor(post, currentUserId);
  }
  if (post.status === 'pending_approval' || post.status === 'scheduled') {
    return isWorkspaceApprover(role);
  }
  return false;
}

export function canSubmitPost(
  post: Pick<Post, 'status' | 'user_id'>,
  role?: WorkspaceRole | null,
  currentUserId?: string | null
): boolean {
  if (post.status !== 'draft') return false;
  return isWorkspaceApprover(role) || isPostAuthor(post, currentUserId);
}

export function canWithdrawPost(
  post: Pick<Post, 'status' | 'user_id'>,
  role?: WorkspaceRole | null,
  currentUserId?: string | null
): boolean {
  if (post.status !== 'pending_approval') return false;
  return isWorkspaceApprover(role) || isPostAuthor(post, currentUserId);
}

export function canApprovePost(
  post: Pick<Post, 'status'>,
  role?: WorkspaceRole | null
): boolean {
  return post.status === 'pending_approval' && isWorkspaceApprover(role);
}

export function canRejectPost(
  post: Pick<Post, 'status'>,
  role?: WorkspaceRole | null
): boolean {
  return post.status === 'pending_approval' && isWorkspaceApprover(role);
}

export function draftCompletenessHints(
  post: Pick<Post, 'status' | 'scheduled_at' | 'post_targets'>
): string[] {
  const hints: string[] = [];
  if (post.status === 'draft' && (post.post_targets?.length ?? 0) === 0) {
    hints.push('Belum ada akun dipilih');
  }
  if ((post.status === 'draft' || post.status === 'pending_approval') && !post.scheduled_at) {
    hints.push('Belum dijadwalkan');
  }
  return hints;
}

export function formatScheduleDisplay(
  scheduledAt: string | null | undefined,
  tz?: string | null
): string {
  if (!scheduledAt) return 'Belum dijadwalkan';
  return formatDateTime(scheduledAt, tz);
}

/**
 * Computes `<input type="datetime-local">` bounds for the approval modal.
 * `minLocal` uses `from` (matching `> Date.now()` in `confirmApprove` and the backend)
 * so valid pre-filled `scheduled_at` timestamps 1-5 minutes ahead are never blocked by HTML5 `min`.
 */
export function resolveApproveScheduleDefaults(
  scheduledAt: string | null | undefined,
  tz?: string | null,
  from: Date = new Date()
): { minLocal: string; initialLocal: string } {
  const minLocal = isoToDatetimeLocal(from.toISOString(), tz);
  let initialLocal = defaultScheduledLocal(tz, from);
  if (scheduledAt) {
    const scheduledMs = Date.parse(scheduledAt);
    if (Number.isFinite(scheduledMs) && scheduledMs > from.getTime() + 60_000) {
      initialLocal = isoToDatetimeLocal(scheduledAt, tz);
    }
  }
  return { minLocal, initialLocal };
}

export function platformLabel(platform: string): string {
  const labels: Record<string, string> = { youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok', threads: 'Threads', pinterest: 'Pinterest' };
  return labels[platform] ?? platform;
}

export function targetDisplayName(target: PostTarget): string {
  const account = target.social_accounts;
  const name = account?.account_name?.trim() || account?.platform_account_id?.trim();
  return name ? `${platformLabel(target.platform)} · ${name}` : platformLabel(target.platform);
}

export function mediaSummary(post: Pick<Post, 'media_asset_ids'>): { hasMedia: boolean; label: string } {
  const count = post.media_asset_ids?.length ?? 0;
  if (count <= 0) return { hasMedia: false, label: 'Tanpa media' };
  return { hasMedia: true, label: count === 1 ? 'Ada 1 media' : `Ada ${count} media` };
}

export function captionPreview(caption: string | null | undefined, max = 160): { text: string; truncated: boolean } {
  const normalized = (caption ?? '').replace(/\s+/g, ' ').trim();
  if (!normalized) return { text: '(Tanpa caption)', truncated: false };
  if (normalized.length <= max) return { text: normalized, truncated: false };
  return { text: `${normalized.slice(0, max).trimEnd()}…`, truncated: true };
}

export function analyticsMetricPills(target: PostTarget): string | null {
  const metrics = target.post_target_analytics;
  if (target.status !== 'published' || metrics?.sync_status !== 'ok') return null;
  const values = [
    metrics.views === null ? null : `👁 ${metrics.views.toLocaleString('id-ID')}`,
    metrics.likes === null ? null : `❤️ ${metrics.likes.toLocaleString('id-ID')}`,
    metrics.comments === null ? null : `💬 ${metrics.comments.toLocaleString('id-ID')}`,
  ].filter(Boolean);
  return values.length ? values.join(' · ') : null;
}
