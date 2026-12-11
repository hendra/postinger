import { useMemo, useState } from 'preact/hooks';
import useSWR from 'swr';
import { Link, useSearch } from 'wouter-preact';
import { Layout } from '../components/Layout';
import { Icon } from '../components/Icon';
import { SocialIcon } from '../components/SocialIcon';
import { PLATFORM_META } from '../components/social-platforms';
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
  const [resumeBusyId, setResumeBusyId] = useState<string | null>(null);

  const items = data?.items ?? [];
  const summarySource = filter === 'all' ? items : (allData?.items ?? items);
  const summary = useMemo(() => summarizePosts(summarySource), [summarySource]);
  const visible = items;

  const upcomingPosts = useMemo(
    () =>
      summarySource
        .filter((p) => p.status === 'scheduled' && Boolean(p.scheduled_at))
        .slice()
        .sort((a, b) => (a.scheduled_at ?? '').localeCompare(b.scheduled_at ?? ''))
        .slice(0, 4),
    [summarySource]
  );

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

  async function resumePausedTarget(postId: string, targetId: string) {
    setResumeBusyId(targetId);
    try {
      await api(`/v1/posts/${postId}/targets/${targetId}/resume`, { method: 'POST' });
      setNotice({ tone: 'ok', text: 'Target publikasi dilanjutkan.' });
      await Promise.all([mutate(), mutateAll()]);
    } catch (error: any) {
      setNotice({ tone: 'err', text: error?.message || 'Target tidak dapat dilanjutkan. Jadwalkan ulang jika jadwal sudah terlewat.' });
    } finally {
      setResumeBusyId(null);
    }
  }

  const needsActionCount = summary.failed + summary.pending_approval;

  return (
    <Layout>
      <div class="page-header queue-page-header workspace-page-header">
        <div>
          <p class="section-kicker">Ruang kerja publikasi</p>
          <h1>Antrian Posting</h1>
          <p class="muted">Lihat progres postingan, jadwal berikutnya, dan hal yang perlu ditangani.</p>
        </div>
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <Link href="/bulk" class="btn"><span class="icon"><Icon name="upload" size={16} /></span>Impor CSV</Link>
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
          <section class="kpi-grid" aria-label="Ringkasan antrian yang dimuat">
            <div class="kpi-card">
              <div class="kpi-top">
                <span class="kpi-label">Terjadwal</span>
                <span class="kpi-icon"><Icon name="calendar" size={16} /></span>
              </div>
              <strong class="kpi-value">{summary.scheduled + summary.processing}</strong>
              <span class="kpi-sub">Menunggu &amp; sedang diproses</span>
            </div>

            <div class="kpi-card">
              <div class="kpi-top">
                <span class="kpi-label">Terbit</span>
                <span class="kpi-icon ok"><Icon name="check" size={16} /></span>
              </div>
              <strong class="kpi-value">{summary.published}</strong>
              <span class="kpi-sub">Berhasil dipublikasikan</span>
            </div>

            <div class="kpi-card">
              <div class="kpi-top">
                <span class="kpi-label">Perlu Tindakan</span>
                <span class={`kpi-icon ${summary.failed > 0 ? 'err' : needsActionCount > 0 ? 'warn' : 'muted'}`}>
                  <Icon name="alert" size={16} />
                </span>
              </div>
              <strong class="kpi-value">{needsActionCount}</strong>
              <span class="kpi-sub">Gagal atau butuh persetujuan</span>
            </div>

            <div class="kpi-card">
              <div class="kpi-top">
                <span class="kpi-label">Total Dimuat</span>
                <span class="kpi-icon muted"><Icon name="analytics" size={16} /></span>
              </div>
              <strong class="kpi-value">{summary.total}</strong>
              <span class="kpi-sub">{summary.draft} draf tersimpan</span>
            </div>
          </section>

          <div class="ops-grid">
            <section class="card workspace-panel" aria-label="Daftar antrian posting">
              <div class="panel-head">
                <h2>Daftar Antrian</h2>
                {isValidating && !isLoading ? (
                  <span class="small muted">Memperbarui...</span>
                ) : (
                  <Link href="/composer" class="panel-link">+ Buat Post</Link>
                )}
              </div>

              <div class="queue-toolbar" style="margin-bottom:14px">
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
              </div>

              {isLoading ? (
                <div class="empty-panel" aria-busy="true">
                  <p class="muted">Memuat antrian posting...</p>
                </div>
              ) : items.length === 0 && filter === 'all' ? (
                <div class="empty-panel">
                  <span class="empty-panel-icon"><Icon name="composer" size={18} /></span>
                  <strong>Belum ada postingan</strong>
                  <p>Mulai dengan membuat postingan pertama untuk akun sosial yang sudah terhubung.</p>
                  <Link href="/composer" class="btn primary">Buat Postingan</Link>
                </div>
              ) : visible.length === 0 ? (
                <div class="empty-panel">
                  <span class="empty-panel-icon"><Icon name="home" size={18} /></span>
                  <strong>
                    {filter === 'draft'
                      ? 'Belum ada draf'
                      : filter === 'pending_approval'
                        ? 'Tidak ada postingan menunggu persetujuan'
                        : filter === 'cancelled'
                          ? 'Tidak ada postingan dibatalkan'
                          : 'Tidak ada postingan untuk filter ini'}
                  </strong>
                  <p>
                    {filter === 'draft'
                      ? 'Simpan ide postingan di Composer sebagai draf untuk melanjutkannya nanti.'
                      : filter === 'pending_approval'
                        ? 'Postingan yang diajukan anggota tim untuk ditinjau akan muncul di sini.'
                        : filter === 'cancelled'
                          ? 'Postingan yang dibatalkan akan muncul di sini.'
                          : 'Coba pilih filter lain untuk melihat postingan yang dimuat.'}
                  </p>
                  <div class="row" style="margin-top:8px;justify-content:center">
                    {filter === 'draft' ? <Link href="/composer" class="btn primary">Buat draf</Link> : null}
                    <button class="btn" type="button" onClick={() => setFilter('all')}>Tampilkan semua</button>
                  </div>
                </div>
              ) : (
                <div class="queue-list">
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
                                    <SocialIcon platform={t.platform} size={14} />
                                    <span class="target-chip-name">{targetDisplayName(t)}</span>
                                    <span class="target-chip-status">{ts.label}{t.last_error ? ' · kendala' : ''}</span>
                                    {analyticsMetricPills(t) ? <span class="metric-pills">{analyticsMetricPills(t)}</span> : null}
                                    {t.status === 'paused' && (workspaceRole === 'owner' || workspaceRole === 'admin') && (
                                      <>
                                        <button type="button" class="btn small" disabled={resumeBusyId === t.id} onClick={() => void resumePausedTarget(p.id, t.id)}>
                                          {resumeBusyId === t.id ? 'Melanjutkan...' : 'Lanjutkan'}
                                        </button>
                                        <Link class="btn small" href={`/composer?edit=${encodeURIComponent(p.id)}`}>Jadwalkan ulang</Link>
                                      </>
                                    )}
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
                                                <SocialIcon platform={t.platform} size={14} />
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
              )}
            </section>

            <aside class="card workspace-panel" aria-label="Jadwal publikasi mendatang">
              <div class="panel-head">
                <h2>Jadwal Mendatang</h2>
                <Link href="/calendar" class="panel-link">Lihat Semua</Link>
              </div>

              {upcomingPosts.length === 0 ? (
                <div class="empty-panel">
                  <span class="empty-panel-icon"><Icon name="calendar" size={18} /></span>
                  <strong>Belum ada jadwal mendatang</strong>
                  <p>Postingan yang dijadwalkan akan tampil di sini.</p>
                  <Link href="/composer" class="btn">Jadwalkan Post</Link>
                </div>
              ) : (
                <div class="upcoming-list">
                  {upcomingPosts.map((p) => {
                    const targets = p.post_targets || [];
                    const preview = captionPreview(p.caption);
                    return (
                      <div class="upcoming-row" key={p.id}>
                        <div class="upcoming-row-main">
                          <div class="upcoming-row-title">{preview.text}</div>
                          <div class="upcoming-row-meta">
                            <span class="upcoming-row-time">
                              <Icon name="clock" size={13} />
                              {p.scheduled_at ? formatDateTime(p.scheduled_at, tz) : ''}
                            </span>
                            <div class="upcoming-row-platforms">
                              {targets.slice(0, 4).map((t) => (
                                <SocialIcon key={t.id} platform={t.platform} size={14} label={PLATFORM_META[t.platform]?.label ?? t.platform} />
                              ))}
                              {targets.length > 4 ? <span class="small muted">+{targets.length - 4}</span> : null}
                            </div>
                          </div>
                        </div>
                        <span class={`badge ${POST_STATUS.scheduled.tone}`}>{POST_STATUS.scheduled.label}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </aside>
          </div>
        </>
      )}

      <PostActionModals state={actions} tz={tz} />
    </Layout>
  );
}
