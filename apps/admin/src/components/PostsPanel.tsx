import { useState } from 'preact/hooks';
import useSWR from 'swr';
import {
  type AdminPost,
  buildPostsQuery,
  fmt,
  PLATFORM_LABELS,
  POST_STATUS_OPTIONS,
  shortId,
  statusLabel,
  statusTone,
} from '../lib/admin-helpers';
import { api } from '../lib/api';
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  ClockIcon,
  PlatformIcon,
  RefreshIcon,
  XIcon,
} from './Icons';

type PostsPanelProps = {
  status: string;
  onStatusChange: (status: string) => void;
  platform: string;
  onPlatformChange: (platform: string) => void;
  userId: string;
  onClearUserFilter: () => void;
  onPostsMutated: () => void;
  onFeedback: (msg: string, err: string) => void;
};

const PLATFORM_FILTERS = [
  { value: '', label: 'Semua' },
  { value: 'youtube', label: 'YouTube' },
  { value: 'instagram', label: 'Instagram' },
  { value: 'facebook', label: 'Facebook' },
  { value: 'tiktok', label: 'TikTok' },
] as const;

function StatusBadgeIcon({ tone }: { tone: 'ok' | 'err' | 'warn' | 'muted' }) {
  if (tone === 'ok') return <CheckCircleIcon size={12} />;
  if (tone === 'err') return <AlertTriangleIcon size={12} />;
  if (tone === 'warn') return <ClockIcon size={12} />;
  return null;
}

export function PostsPanel({
  status,
  onStatusChange,
  platform,
  onPlatformChange,
  userId,
  onClearUserFilter,
  onPostsMutated,
  onFeedback,
}: PostsPanelProps) {
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const swrKey = ['admin-posts', status, platform, userId] as const;
  const posts = useSWR(swrKey, async () => {
    if (status === 'failed_any') {
      const [failedRes, partialRes] = await Promise.all([
        api<{ posts: AdminPost[] }>(buildPostsQuery({ status: 'failed', platform, userId })),
        api<{ posts: AdminPost[] }>(buildPostsQuery({ status: 'partial_failed', platform, userId })),
      ]);
      const merged = [...(failedRes.posts ?? []), ...(partialRes.posts ?? [])];
      merged.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      return { posts: merged };
    }
    return api<{ posts: AdminPost[] }>(buildPostsQuery({ status, platform, userId }));
  });

  async function retry(id: string) {
    if (retryingId) return;
    onFeedback('', '');
    setRetryingId(id);
    try {
      const r = await api<{ reset: number }>(`/v1/admin/posts/${id}/retry`, { method: 'POST' });
      onFeedback(
        r.reset > 0 ? `Retry dimulai untuk ${r.reset} target gagal.` : 'Tidak ada target gagal yang perlu di-retry.',
        '',
      );
      await posts.mutate();
      onPostsMutated();
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : 'Gagal memulai retry.';
      onFeedback('', message);
    } finally {
      setRetryingId(null);
    }
  }

  const postItems = posts.data?.posts ?? [];

  return (
    <section class="panel" id="panel-posts" role="tabpanel" aria-labelledby="tab-posts">
      <div class="panel-header">
        <div>
          <h2>Postingan</h2>
          <p class="small">Pantau status publikasi, target akun sosial, dan retry target yang gagal.</p>
        </div>
        <div class="panel-actions">
          {userId && (
            <span class="active-user-chip">
              <span>User: {shortId(userId)}</span>
              <button
                type="button"
                class="icon-btn"
                style="width:20px;height:20px"
                onClick={onClearUserFilter}
                aria-label="Hapus filter pengguna"
                title="Hapus filter pengguna"
              >
                <XIcon size={12} />
              </button>
            </span>
          )}
          <button
            type="button"
            class="btn sm"
            onClick={() => void posts.mutate()}
            disabled={posts.isValidating}
          >
            <RefreshIcon size={14} className={posts.isValidating ? 'spin' : undefined} />
            <span>Muat ulang</span>
          </button>
        </div>
      </div>

      <div class="filter-bar">
        <div class="filter-row">
          <span class="filter-label">Status</span>
          <div class="chip-group" role="group" aria-label="Filter status postingan">
            {POST_STATUS_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                class={`chip ${opt.value === 'failed_any' ? 'chip-danger' : ''}`}
                aria-pressed={status === opt.value}
                onClick={() => onStatusChange(opt.value)}
              >
                {opt.value === 'failed_any' && <AlertTriangleIcon size={13} />}
                <span>{opt.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div class="filter-row">
          <span class="filter-label">Platform</span>
          <div class="chip-group" role="group" aria-label="Filter platform">
            {PLATFORM_FILTERS.map((pf) => (
              <button
                key={pf.value}
                type="button"
                class="chip"
                aria-pressed={platform === pf.value}
                onClick={() => onPlatformChange(pf.value)}
              >
                {pf.value ? <PlatformIcon platform={pf.value} size={14} /> : null}
                <span>{pf.label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {posts.error && (
        <div class="state-error" role="alert">
          <div>
            <strong>Gagal memuat postingan</strong>
            <p>{posts.error instanceof Error ? posts.error.message : 'Coba muat ulang daftar postingan.'}</p>
          </div>
          <button class="btn sm" type="button" onClick={() => void posts.mutate()}>
            Coba lagi
          </button>
        </div>
      )}

      {posts.isLoading && !posts.data ? (
        <div class="state-box" role="status">
          Memuat postingan...
        </div>
      ) : (
        <div class="table-wrap" tabIndex={0} aria-label="Tabel postingan, dapat digeser secara horizontal">
          <table>
            <thead>
              <tr>
                <th>Jadwal</th>
                <th>Pengguna</th>
                <th>Caption</th>
                <th>Status</th>
                <th>Target platform</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {postItems.map((p) => {
                const caption = (p.caption || '').trim();
                const preview = caption ? (caption.length > 90 ? `${caption.slice(0, 90)}…` : caption) : '(Tanpa caption)';
                const canRetry = ['failed', 'partial_failed'].includes(p.status);
                const isRetrying = retryingId === p.id;
                const postTone = statusTone(p.status);

                return (
                  <tr key={p.id}>
                    <td style="white-space:nowrap">
                      <div>
                        {p.scheduled_at ? (
                          fmt(p.scheduled_at)
                        ) : (
                          <span class="muted">Belum dijadwalkan</span>
                        )}
                      </div>
                      <div class="small">
                        ID: <span class="mono">{shortId(p.id)}</span>
                      </div>
                    </td>
                    <td>
                      <div class="mono" title={p.user_id}>
                        {shortId(p.user_id)}
                      </div>
                    </td>
                    <td class="caption-cell">
                      <p class="caption-preview">{preview}</p>
                      {caption.length > 90 && (
                        <details class="details-inline">
                          <summary>Lihat selengkapnya</summary>
                          <div class="small" style="margin-top:6px;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--ink)">
                            {caption}
                          </div>
                        </details>
                      )}
                    </td>
                    <td>
                      <span class={`badge ${postTone}`}>
                        <StatusBadgeIcon tone={postTone} />
                        <span>{statusLabel(p.status, 'post')}</span>
                      </span>
                    </td>
                    <td>
                      <div class="target-list">
                        {(p.post_targets || []).length === 0 ? (
                          <span class="small">Tidak ada target.</span>
                        ) : (
                          (p.post_targets || []).map((t) => {
                            const targetTone = statusTone(t.status);
                            const accountLabel =
                              t.social_accounts?.account_name ||
                              t.social_accounts?.platform_account_id ||
                              PLATFORM_LABELS[t.platform] ||
                              t.platform;

                            return (
                              <div key={t.id} class="target-card">
                                <div class="target-head">
                                  <span class="target-account">
                                    <PlatformIcon platform={t.platform} size={15} />
                                    <span>{accountLabel}</span>
                                  </span>
                                  <span class={`badge ${targetTone}`}>
                                    <StatusBadgeIcon tone={targetTone} />
                                    <span>{statusLabel(t.status, 'target')}</span>
                                  </span>
                                </div>
                                <div class="small" style="margin-top:4px;font-variant-numeric:tabular-nums">
                                  {PLATFORM_LABELS[t.platform] || t.platform} • Percobaan: {t.attempts ?? 0}
                                </div>
                                {t.last_error ? <div class="error-text">{t.last_error}</div> : null}
                              </div>
                            );
                          })
                        )}
                      </div>
                    </td>
                    <td>
                      {canRetry ? (
                        <button
                          class="btn danger-soft sm"
                          type="button"
                          disabled={isRetrying}
                          aria-busy={isRetrying}
                          onClick={() => void retry(p.id)}
                        >
                          <RefreshIcon size={13} className={isRetrying ? 'spin' : undefined} />
                          <span>{isRetrying ? 'Memproses...' : 'Retry gagal'}</span>
                        </button>
                      ) : (
                        <span class="small muted">-</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {postItems.length === 0 && (
                <tr>
                  <td colSpan={6} class="empty-cell">
                    {status || platform || userId
                      ? 'Tidak ada postingan yang cocok dengan filter aktif.'
                      : 'Belum ada postingan.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
