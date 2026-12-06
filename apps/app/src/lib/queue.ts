import type { Post, PostTarget } from './types';

export type QueueFilter = 'all' | 'scheduled' | 'processing' | 'published' | 'failed' | 'cancelled';

export const QUEUE_FILTERS: Array<{ id: QueueFilter; label: string }> = [
  { id: 'all', label: 'Semua' },
  { id: 'scheduled', label: 'Terjadwal' },
  { id: 'processing', label: 'Diproses' },
  { id: 'published', label: 'Terbit' },
  { id: 'failed', label: 'Gagal' },
  { id: 'cancelled', label: 'Dibatalkan' },
];

export const POST_STATUS: Record<Post['status'], { label: string; tone: 'warn' | 'ok' | 'err' | 'muted' }> = {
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
    scheduled: posts.filter((p) => p.status === 'scheduled').length,
    processing: posts.filter((p) => p.status === 'processing').length,
    published: posts.filter((p) => p.status === 'published').length,
    failed: posts.filter((p) => p.status === 'failed' || p.status === 'partial_failed').length,
    cancelled: posts.filter((p) => p.status === 'cancelled').length,
  };
}

export function canCancelPost(post: Pick<Post, 'status'>): boolean {
  return post.status === 'scheduled' || post.status === 'processing';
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
