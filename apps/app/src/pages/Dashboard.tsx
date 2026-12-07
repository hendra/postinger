import { useMemo, useState } from 'preact/hooks';
import useSWR from 'swr';
import { Link, useSearch } from 'wouter-preact';
import { Layout } from '../components/Layout';
import { Icon } from '../components/Icon';
import {
  PostActionButtons,
  PostActionModals,
  usePostActionState,
} from '../components/PostActionControls';
import { api } from '../lib/api';
import { formatDateTime } from '../lib/timezone';
import {
  FILTER_STATUS_PARAM,
  POST_STATUS,
  QUEUE_FILTERS,
  TARGET_STATUS,
  analyticsMetricPills,
  captionPreview,
  draftCompletenessHints,
  mediaSummary,
  parseQueueFilter,
  summarizePosts,
  targetDisplayName,
  type QueueFilter,
} from '../lib/queue';
import type { MeResponse, Post } from '../lib/types';

export function Dashboard() {
  const search = useSearch();
  const [filter, setFilter] = useState<QueueFilter>(() =>
    parseQueueFilter(new URLSearchParams(search).get('filter'))
  );
  const statusParam = FILTER_STATUS_PARAM[filter];
  const listPath = statusParam
    ? `/v1/posts?limit=50&status=${encodeURIComponent(statusParam)}`
    : '/v1/posts?limit=50';
  const { data, error, isLoading, isValidating, mutate } = useSWR(listPath, (p) => api<{ items: Post[] }>(p));
  const { data: allData, mutate: mutateAll } = useSWR(filter === 'all' ? null : '/v1/posts?limit=50', (p) => api<{ items: Post[] }>(p));
  const { data: meData } = useSWR('/v1/me', (p) => api<MeResponse>(p));
  const tz = meData?.profile?.timezone;
  const currentUserId = meData?.profile?.id;
  const workspaceRole = meData?.workspace?.role;

  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const items = data?.items ?? [];
  const summarySource = filter === 'all' ? items : (allData?.items ?? items);
  const summary = useMemo(() => summarizePosts(summarySource), [summarySource]);
  const visible = items;

  const actions = usePostActionState({
    tz,
    onSuccess: async (text) => {
      setNotice({ tone: 'ok', text });
      await Promise.all([mutate(), mutateAll()]);
    },
    onError: (text) => {
      setNotice(text ? { tone: 'err', text } : null);
    },
  });

  function toggleExpanded(id: string) {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  return (
    <Layout>
      <div class="page-header queue-page-header">
        <div>
          <h1>Antrian Posting</h1>
          <p class="muted">Pantau jadwal, tujuan platform, dan hasil publikasi postingan kamu.</p>
        </div>
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <Link href="/bulk" class="btn"><span class="icon"><Icon name="media" size={16} /></span>Impor CSV</Link>
          <Link href="/composer" class="btn primary"><span class="icon"><Icon name="plus" size={16} /></span>Buat postingan</Link>
        </div>
      </div>

      <div aria-live="polite" class="sr-live">
        {notice?.text ?? ''}
      </div>

      {notice && (
        <div class={`alert ${notice.tone === 'err' ? 'error' : 'ok'}`} style="margin-bottom:16px" role={notice.tone === 'err' ? 'alert' : 'status'}>
          {notice.text}
        </div>
      )}

      {error && !isLoading && (
        <div class="card queue-state-card" role="alert">
          <h2>Gagal memuat antrian</h2>
          <p class="muted" style="margin:6px 0 0">{(error as any)?.message || 'Terjadi kesalahan saat memuat antrian.'}</p>
          <div style="margin-top:14px">
            <button class="btn" type="button" onClick={() => void mutate()}>Coba lagi</button>
          </div>
        </div>
      )}

      {!error && (
        <>
          <section class="queue-summary" aria-label="Ringkasan antrian yang dimuat">
            <div class="queue-stat"><div class="queue-stat-top"><span class="queue-stat-label">Dimuat</span><span class="queue-stat-icon"><Icon name="analytics" size={15} /></span></div><strong class="queue-stat-value">{summary.total}</strong></div>
            <div class="queue-stat"><div class="queue-stat-top"><span class="queue-stat-label">Draf</span><span class="queue-stat-icon muted"><Icon name="composer" size={15} /></span></div><strong class="queue-stat-value">{summary.draft}</strong></div>
            <div class="queue-stat"><div class="queue-stat-top"><span class="queue-stat-label">Persetujuan</span><span class="queue-stat-icon"><Icon name="accounts" size={15} /></span></div><strong class="queue-stat-value">{summary.pending_approval}</strong></div>
            <div class="queue-stat"><div class="queue-stat-top"><span class="queue-stat-label">Terjadwal</span><span class="queue-stat-icon"><Icon name="calendar" size={15} /></span></div><strong class="queue-stat-value">{summary.scheduled}</strong></div>
            <div class="queue-stat"><div class="queue-stat-top"><span class="queue-stat-label">Diproses</span><span class="queue-stat-icon"><Icon name="composer" size={15} /></span></div><strong class="queue-stat-value">{summary.processing}</strong></div>
            <div class="queue-stat"><div class="queue-stat-top"><span class="queue-stat-label">Terbit</span><span class="queue-stat-icon ok"><Icon name="check" size={15} /></span></div><strong class="queue-stat-value">{summary.published}</strong></div>
            <div class="queue-stat"><div class="queue-stat-top"><span class="queue-stat-label">Gagal</span><span class="queue-stat-icon err"><Icon name="close" size={15} /></span></div><strong class="queue-stat-value">{summary.failed}</strong></div>
            <div class="queue-stat"><div class="queue-stat-top"><span class="queue-stat-label">Dibatalkan</span><span class="queue-stat-icon muted"><Icon name="close" size={15} /></span></div><strong class="queue-stat-value">{summary.cancelled}</strong></div>
          </section>
          <p class="small queue-summary-note">Ringkasan ini berdasarkan {summary.total} postingan yang dimuat.</p>

          <div class="queue-toolbar">
            <div class="queue-filters" role="group" aria-label="Filter status antrian">
              {QUEUE_FILTERS.map((item) => {
                const active = filter === item.id;
                const count =
                  item.id === 'all' ? summary.total
                  : item.id === 'draft' ? summary.draft
                  : item.id === 'pending_approval' ? summary.pending_approval
                  : item.id === 'scheduled' ? summary.scheduled
                  : item.id === 'processing' ? summary.processing
                  : item.id === 'published' ? summary.published
                  : item.id === 'failed' ? summary.failed
                  : summary.cancelled;
                return (
                  <button
                    key={item.id}
                    type="button"
                    class={`queue-filter${active ? ' active' : ''}`}
                    aria-pressed={active}
                    onClick={() => setFilter(item.id)}
                  >
                    <span>{item.label}</span>
                    <span class="queue-filter-count" aria-hidden="true">{count}</span>
                  </button>
                );
              })}
            </div>
            {isValidating && !isLoading && <span class="small muted">Memperbarui...</span>}
          </div>
        </>
      )}

      {isLoading ? (
        <div class="card queue-state-card" aria-busy="true">
          <p class="muted">Memuat antrian posting...</p>
        </div>
      ) : !error && items.length === 0 && filter === 'all' ? (
        <div class="card queue-empty">
          <h2>Belum ada postingan</h2>
          <p class="muted" style="margin:6px 0 0">Mulai dengan membuat postingan pertama untuk akun sosial yang sudah terhubung.</p>
          <div style="margin-top:14px"><Link href="/composer" class="btn primary">Buat Postingan</Link></div>
        </div>
      ) : !error && visible.length === 0 ? (
        <div class="card queue-state-card">
          <h2>
            {filter === 'draft'
              ? 'Belum ada draf.'
              : filter === 'pending_approval'
                ? 'Tidak ada postingan menunggu persetujuan.'
                : filter === 'cancelled'
                  ? 'Tidak ada postingan dibatalkan.'
                  : 'Tidak ada postingan untuk filter ini'}
          </h2>
          <p class="muted" style="margin:6px 0 0">
            {filter === 'draft'
              ? 'Simpan ide postingan di Composer sebagai draf untuk melanjutkannya nanti.'
              : filter === 'pending_approval'
                ? 'Postingan yang diajukan anggota tim untuk ditinjau akan muncul di sini.'
                : filter === 'cancelled'
                  ? 'Postingan yang dibatalkan akan muncul di sini.'
                  : 'Coba pilih filter lain untuk melihat postingan yang dimuat.'}
          </p>
          <div class="row" style="margin-top:14px;justify-content:center">
            {filter === 'draft' ? (
              <Link href="/composer" class="btn primary">Buat draf</Link>
            ) : null}
            <button class="btn" type="button" onClick={() => setFilter('all')}>Tampilkan semua</button>
          </div>
        </div>
      ) : !error ? (
        <div class="queue-list" aria-label="Daftar antrian posting">
          {visible.map((p) => {
            const st = POST_STATUS[p.status] || { label: p.status, tone: 'muted' as const };
            const preview = captionPreview(p.caption);
            const media = mediaSummary(p);
            const isExpanded = Boolean(expanded[p.id]);
            const detailId = `post-detail-${p.id}`;
            const targets = p.post_targets || [];
            const hasFailures = targets.some((t) => t.status === 'failed' || t.last_error);
            const completeness = draftCompletenessHints(p);
            return (
              <article class="queue-card" key={p.id}>
                <div class="queue-top">
                  <div class="queue-main">
                    <div class="queue-meta">
                      <span class={`badge ${st.tone}`}>{st.label}</span>
                      <span class="queue-time">
                        <span class="queue-time-label">Jadwal: </span>
                        {p.scheduled_at ? (
                          <time dateTime={p.scheduled_at}>{formatDateTime(p.scheduled_at, tz)}</time>
                        ) : (
                          <span>Belum dijadwalkan</span>
                        )}
                      </span>
                      <span class={`queue-media-pill${media.hasMedia ? ' has-media' : ''}`}>
                        {media.label}
                      </span>
                      {completeness.map((hint) => (
                        <span key={hint} class="queue-hint-pill">{hint}</span>
                      ))}
                    </div>

                    <div class="queue-caption">{preview.text}</div>

                    {p.rejection_reason && (
                      <div class="queue-rejection-note" role="status">
                        <strong>Alasan penolakan:</strong> {p.rejection_reason}
                      </div>
                    )}

                    <div class="queue-targets" aria-label="Tujuan postingan">
                      {targets.length === 0 ? (
                        <span class="small muted">Belum ada akun target.</span>
                      ) : targets.map((t) => {
                        const ts = TARGET_STATUS[t.status] || { label: t.status, tone: 'muted' as const };
                        return (
                          <span class={`target-chip ${ts.tone}`} key={t.id} title={t.last_error || undefined}>
                            <span class="target-chip-name">{targetDisplayName(t)}</span>
                            <span class="target-chip-status">{ts.label}{t.last_error ? ' · ada kendala' : ''}</span>
                            {analyticsMetricPills(t) ? <span class="metric-pills">{analyticsMetricPills(t)}</span> : null}
                          </span>
                        );
                      })}
                    </div>

                    {(preview.truncated || targets.length > 0 || hasFailures) && (
                      <div class="queue-detail-wrap">
                        <button
                          type="button"
                          class="queue-detail-toggle"
                          aria-expanded={isExpanded}
                          aria-controls={detailId}
                          onClick={() => toggleExpanded(p.id)}
                        >
                          {isExpanded ? 'Sembunyikan detail' : 'Lihat detail'}
                        </button>

                        {isExpanded && (
                          <div id={detailId} class="queue-detail">
                            <div class="queue-detail-block">
                              <p class="queue-detail-label">Caption lengkap</p>
                              <p class="queue-detail-text">{p.caption?.trim() || '(Tanpa caption)'}</p>
                            </div>
                            <div class="queue-detail-block">
                              <p class="queue-detail-label">Status per target</p>
                              {targets.length === 0 ? (
                                <p class="small muted">Tidak ada target.</p>
                              ) : (
                                <ul class="queue-target-detail-list">
                                  {targets.map((t) => {
                                    const ts = TARGET_STATUS[t.status] || { label: t.status, tone: 'muted' as const };
                                    return (
                                      <li class="queue-target-detail" key={t.id}>
                                        <span class="queue-target-detail-name">{targetDisplayName(t)}</span>
                                        <span class={`badge ${ts.tone}`}>{ts.label}</span>
                                        {analyticsMetricPills(t) ? <span class="metric-pills">{analyticsMetricPills(t)}</span> : null}
                                        {t.last_error ? <p class="queue-target-error" role="status">{t.last_error}</p> : null}
                                      </li>
                                    );
                                  })}
                                </ul>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div class="queue-actions">
                    <PostActionButtons
                      post={p}
                      role={workspaceRole}
                      currentUserId={currentUserId}
                      state={actions}
                    />
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : null}

      <PostActionModals state={actions} tz={tz} />
    </Layout>
  );
}
