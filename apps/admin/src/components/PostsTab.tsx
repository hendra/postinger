import { useState } from 'preact/hooks';
import useSWR from 'swr';
import { PHASE1_PLATFORMS } from '@postinger/shared';
import { api } from '../lib/api';
import {
  fmt,
  PLATFORM_LABELS,
  POST_STATUS_OPTIONS,
  shortId,
  statusLabel,
  statusTone,
} from '../lib/format';

type Target = {
  id: string;
  platform: string;
  status: string;
  attempts: number;
  last_error: string | null;
  social_accounts?: { account_name: string | null; platform_account_id: string } | null;
};

type Post = {
  id: string;
  user_id: string;
  caption: string;
  scheduled_at: string;
  status: string;
  created_at: string;
  finalized_at: string | null;
  post_targets: Target[];
};

type PostsResponse = {
  posts: Post[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
};

const PAGE_LIMIT = 20;

type PostsTabProps = {
  onFeedback: (msg: string, err?: string) => void;
};

export function PostsTab({ onFeedback }: PostsTabProps) {
  const [postStatus, setPostStatus] = useState('');
  const [platform, setPlatform] = useState('');
  const [offset, setOffset] = useState(0);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const params = new URLSearchParams({
    limit: String(PAGE_LIMIT),
    offset: String(offset),
  });
  if (postStatus) params.set('status', postStatus);
  if (platform) params.set('platform', platform);

  const posts = useSWR(`/v1/admin/posts?${params.toString()}`, (p: string) => api<PostsResponse>(p));

  async function retry(id: string) {
    if (retryingId) return;
    onFeedback('', '');
    setRetryingId(id);
    try {
      const r = await api<{ reset: number }>(`/v1/admin/posts/${id}/retry`, { method: 'POST' });
      onFeedback(
        r.reset > 0 ? `Retry dimulai untuk ${r.reset} target gagal.` : 'Tidak ada target gagal yang perlu di-retry.',
      );
      await posts.mutate();
    } catch (e: any) {
      onFeedback('', e?.message || 'Gagal memulai retry.');
    } finally {
      setRetryingId(null);
    }
  }

  const postItems = posts.data?.posts ?? [];
  const total = posts.data?.total ?? 0;
  const hasMore = posts.data?.hasMore ?? false;
  const hasPrev = offset > 0;

  return (
    <section class="panel" id="panel-posts" role="tabpanel" aria-labelledby="tab-posts">
      <div class="panel-header">
        <div>
          <h2>Postingan</h2>
          <p class="small">Pantau status posting, target platform, dan retry yang gagal.</p>
        </div>
        <div class="panel-actions">
          <label class="control control-inline" for="post-platform-filter">
            <span>Platform</span>
            <select
              id="post-platform-filter"
              class="select-input"
              value={platform}
              onChange={(e) => {
                setPlatform((e.target as HTMLSelectElement).value);
                setOffset(0);
              }}
            >
              <option value="">Semua platform</option>
              {PHASE1_PLATFORMS.map((p) => (
                <option key={p} value={p}>{PLATFORM_LABELS[p]}</option>
              ))}
            </select>
          </label>
          <label class="control control-inline" for="post-status-filter">
            <span>Status</span>
            <select
              id="post-status-filter"
              class="select-input"
              value={postStatus}
              onChange={(e) => {
                setPostStatus((e.target as HTMLSelectElement).value);
                setOffset(0);
              }}
            >
              {POST_STATUS_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {posts.error && (
        <div class="state-error" role="alert">
          <div>
            <strong>Gagal memuat postingan</strong>
            <p>{(posts.error as any)?.message || 'Coba muat ulang daftar postingan.'}</p>
          </div>
          <button class="btn" type="button" onClick={() => void posts.mutate()}>Coba lagi</button>
        </div>
      )}

      {posts.isLoading && !posts.data ? (
        <div class="state-box" role="status">Memuat postingan...</div>
      ) : (
        <>
          <div class="table-wrap" tabIndex={0} aria-label="Tabel postingan, dapat digeser secara horizontal">
            <table>
              <thead>
                <tr>
                  <th>Jadwal</th>
                  <th>Pengguna</th>
                  <th>Caption</th>
                  <th>Status</th>
                  <th>Target</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {postItems.map((p) => {
                  const caption = (p.caption || '').trim();
                  const preview = caption
                    ? caption.length > 90
                      ? `${caption.slice(0, 90)}…`
                      : caption
                    : '(Tanpa caption)';
                  const canRetry = ['failed', 'partial_failed'].includes(p.status);
                  const isRetrying = retryingId === p.id;
                  return (
                    <tr key={p.id}>
                      <td>
                        <div>{fmt(p.scheduled_at)}</div>
                        <div class="small">ID: <span class="mono">{shortId(p.id)}</span></div>
                      </td>
                      <td>
                        <div class="mono" title={p.user_id}>{shortId(p.user_id)}</div>
                      </td>
                      <td class="caption-cell">
                        <p class="caption-preview">{preview}</p>
                        {caption.length > 90 && (
                          <details class="details-inline">
                            <summary>Lihat selengkapnya</summary>
                            <div class="small" style="margin-top:8px;white-space:pre-wrap;overflow-wrap:anywhere;color:#3f3f4f">
                              {caption}
                            </div>
                          </details>
                        )}
                      </td>
                      <td>
                        <span class={`badge ${statusTone(p.status)}`}>{statusLabel(p.status, 'post')}</span>
                      </td>
                      <td>
                        <div class="target-list">
                          {(p.post_targets || []).length === 0 ? (
                            <span class="small">Tidak ada target.</span>
                          ) : (
                            (p.post_targets || []).map((t) => (
                              <div key={t.id} class="target-item">
                                <div class="target-head">
                                  <span class="small" style="font-weight:700;color:#3f3f4f">
                                    {(PLATFORM_LABELS as Record<string, string>)[t.platform] || t.platform}
                                  </span>
                                  <span class={`badge ${statusTone(t.status)}`}>{statusLabel(t.status, 'target')}</span>
                                </div>
                                <div class="small">Percobaan: {t.attempts ?? 0}</div>
                                {t.last_error ? <div class="error-text">{t.last_error}</div> : null}
                              </div>
                            ))
                          )}
                        </div>
                      </td>
                      <td>
                        {canRetry ? (
                          <button
                            class="btn sm"
                            type="button"
                            disabled={isRetrying}
                            aria-busy={isRetrying}
                            onClick={() => void retry(p.id)}
                          >
                            {isRetrying ? 'Memproses...' : 'Retry gagal'}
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
                      {postStatus || platform
                        ? 'Tidak ada postingan untuk filter ini.'
                        : 'Belum ada postingan.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div class="panel-header" style="margin-top:12px;margin-bottom:0">
            <span class="small muted">
              {total > 0
                ? `Menampilkan ${offset + 1}–${offset + postItems.length} dari ${total.toLocaleString('id-ID')} postingan`
                : '0 postingan'}
            </span>
            <div class="panel-actions">
              <button
                class="btn sm ghost"
                type="button"
                disabled={!hasPrev}
                onClick={() => setOffset(Math.max(0, offset - PAGE_LIMIT))}
              >
                Sebelumnya
              </button>
              <button
                class="btn sm ghost"
                type="button"
                disabled={!hasMore}
                onClick={() => setOffset(offset + PAGE_LIMIT)}
              >
                Berikutnya
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
