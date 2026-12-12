import { useMemo, useState } from 'preact/hooks';
import useSWR from 'swr';
import { Link } from 'wouter-preact';
import { Layout } from '../components/Layout';
import { Icon } from '../components/Icon';
import { SocialIcon } from '../components/SocialIcon';
import {
  PostActionButtons,
  PostActionModals,
  usePostActionState,
} from '../components/PostActionControls';
import { api } from '../lib/api';
import { formatDateTime, tzConfig } from '../lib/timezone';
import {
  POST_STATUS,
  TARGET_STATUS,
  analyticsMetricPills,
  captionPreview,
  draftCompletenessHints,
  formatScheduleDisplay,
  platformLabel,
  targetDisplayName,
} from '../lib/queue';
import type { MeResponse, Post } from '../lib/types';

type View = 'month' | 'week';
type UnscheduledFilter = 'all' | 'draft' | 'pending_approval';

function ymdInTz(date: Date, tz: string) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
function addDaysYmd(ymd: string, days: number) {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function startOfWeek(ymd: string) {
  const d = new Date(`${ymd}T00:00:00Z`);
  const day = d.getUTCDay(); // 0 Sun
  const diff = (day + 6) % 7; // Monday start
  d.setUTCDate(d.getUTCDate() - diff);
  return d.toISOString().slice(0, 10);
}
function startOfMonth(ymd: string) { return ymd.slice(0, 8) + '01'; }
function endOfMonth(ymd: string) {
  const d = new Date(`${ymd.slice(0, 8)}01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString().slice(0, 10);
}
function monthLabel(ymd: string, tz: string) {
  const d = new Date(`${ymd}T12:00:00Z`);
  return new Intl.DateTimeFormat('id-ID', { timeZone: tz, month: 'long', year: 'numeric' }).format(d);
}
function dayLabel(ymd: string, tz: string) {
  const d = new Date(`${ymd}T12:00:00Z`);
  return new Intl.DateTimeFormat('id-ID', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' }).format(d);
}
function rangeFor(view: View, anchorYmd: string) {
  if (view === 'week') {
    const start = startOfWeek(anchorYmd);
    return { start, end: addDaysYmd(start, 7) };
  }
  const mStart = startOfMonth(anchorYmd);
  const gridStart = startOfWeek(mStart);
  // 6 weeks grid covers all months
  const gridEnd = addDaysYmd(gridStart, 42);
  return { start: gridStart, end: gridEnd };
}

export function Calendar() {
  const { data: meData } = useSWR('/v1/me', (p) => api<MeResponse>(p));
  const tz = meData?.profile?.timezone || 'Asia/Jakarta';
  const tzLabel = tzConfig(tz).label;
  const currentUserId = meData?.profile?.id;
  const workspaceRole = meData?.workspace?.role;
  const today = ymdInTz(new Date(), tz);

  const [view, setView] = useState<View>('month');
  const [anchor, setAnchor] = useState(() => ymdInTz(new Date(), tz));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [unscheduledFilter, setUnscheduledFilter] = useState<UnscheduledFilter>('all');
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const range = useMemo(() => rangeFor(view, anchor), [view, anchor]);
  // Expand UTC query window so posts near timezone boundaries are not missed;
  // client-side grouping by user timezone determines the visible day.
  const fromIso = `${addDaysYmd(range.start, -1)}T00:00:00Z`;
  const toIso = `${addDaysYmd(range.end, 1)}T00:00:00Z`;
  const key = `/v1/posts?from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}`;
  const { data, error, isLoading, mutate } = useSWR(key, (p) => api<{ items: Post[] }>(p));
  const {
    data: draftsData,
    isLoading: draftsLoading,
    mutate: mutateDrafts,
  } = useSWR('/v1/posts?status=draft,pending_approval&limit=50', (p) => api<{ items: Post[] }>(p));
  const items = data?.items ?? [];
  const draftAndPendingItems = draftsData?.items ?? [];

  const unscheduledItems = useMemo(() => {
    const base = draftAndPendingItems.filter((p) => !p.scheduled_at);
    if (unscheduledFilter === 'all') return base;
    return base.filter((p) => p.status === unscheduledFilter);
  }, [draftAndPendingItems, unscheduledFilter]);

  const byDay = useMemo(() => {
    const map = new Map<string, Post[]>();
    for (const p of items) {
      if (!p.scheduled_at) continue;
      const day = ymdInTz(new Date(p.scheduled_at), tz);
      const arr = map.get(day) ?? [];
      arr.push(p);
      map.set(day, arr);
    }
    for (const arr of map.values()) {
      arr.sort((a, b) => (a.scheduled_at ?? '').localeCompare(b.scheduled_at ?? ''));
    }
    return map;
  }, [items, tz]);

  const days = useMemo(() => {
    const out: string[] = [];
    const total = view === 'week' ? 7 : 42;
    for (let i = 0; i < total; i++) out.push(addDaysYmd(range.start, i));
    return out;
  }, [range.start, view]);

  const selected =
    items.find((p) => p.id === selectedId) ??
    draftAndPendingItems.find((p) => p.id === selectedId) ??
    null;

  const actions = usePostActionState({
    tz,
    onSuccess: async (text) => {
      setNotice({ tone: 'ok', text });
      await Promise.all([mutate(), mutateDrafts()]);
    },
    onError: (text) => {
      setNotice(text ? { tone: 'err', text } : null);
    },
  });

  function move(delta: number) {
    setSelectedDay(null);
    setSelectedId(null);
    if (view === 'week') setAnchor((a) => addDaysYmd(a, delta * 7));
    else {
      const d = new Date(`${startOfMonth(anchor)}T12:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() + delta);
      setAnchor(d.toISOString().slice(0, 10));
    }
  }

  const title = view === 'week'
    ? `${dayLabel(range.start, tz)} – ${dayLabel(addDaysYmd(range.end, -1), tz)}`
    : monthLabel(anchor, tz);

  return (
    <Layout>
      <div class="page-header workspace-page-header">
        <div>
          <p class="section-kicker">Perencanaan</p>
          <h1>Kalender</h1>
          <p class="muted">Atur dan tinjau jadwal postingan dalam zona waktu {tzLabel}.</p>
        </div>
        <Link href="/composer" class="btn primary"><span class="icon"><Icon name="plus" size={16} /></span>Buat postingan</Link>
      </div>

      {notice && <div class={`alert ${notice.tone === 'err' ? 'error' : 'ok'}`} style="margin-bottom:16px" role={notice.tone === 'err' ? 'alert' : 'status'}>{notice.text}</div>}
      {error && <div class="alert error" style="margin-bottom:16px" role="alert">{(error as any)?.message || 'Gagal memuat kalender.'}</div>}

      <div class="card cal-toolbar workspace-panel">
        <div class="cal-toolbar-inner">
          <div class="cal-nav">
            <button class="btn" type="button" onClick={() => move(-1)} aria-label={view === 'week' ? 'Minggu sebelumnya' : 'Bulan sebelumnya'}><Icon name="chevron-left" size={16} /></button>
            <button class="btn" type="button" onClick={() => setAnchor(today)}>Hari ini</button>
            <button class="btn" type="button" onClick={() => move(1)} aria-label={view === 'week' ? 'Minggu berikutnya' : 'Bulan berikutnya'}><Icon name="chevron-right" size={16} /></button>
          </div>
          <div class="cal-title-wrap">
            <h2 class="cal-title">{title}</h2>
            <p class="small muted">Zona waktu {tzLabel}</p>
          </div>
          <div class="segmented" role="group" aria-label="Tampilan kalender">
            <button class={`seg${view === 'month' ? ' active' : ''}`} type="button" aria-pressed={view === 'month'} onClick={() => setView('month')}>Bulan</button>
            <button class={`seg${view === 'week' ? ' active' : ''}`} type="button" aria-pressed={view === 'week'} onClick={() => setView('week')}>Minggu</button>
          </div>
        </div>
      </div>

      <div class="cal-layout">
        <div class="card cal-calendar-card workspace-panel">
          {isLoading ? <p class="muted">Memuat kalender...</p> : (
            <div class={`cal-grid ${view === 'week' ? 'week' : 'month'}`} role="grid" aria-label="Kalender posting">
              {['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'].map((d) => <div key={d} class="cal-head" role="columnheader">{d}</div>)}
              {days.map((day) => {
                const dayPosts = byDay.get(day) ?? [];
                const inMonth = day.slice(0, 7) === anchor.slice(0, 7);
                const isToday = day === today;
                const weekday = new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', weekday: 'short' }).format(new Date(`${day}T12:00:00Z`));
                return (
                  <div key={day} class={`cal-cell${!inMonth && view === 'month' ? ' muted-cell' : ''}${isToday ? ' today' : ''}${selectedDay === day ? ' day-selected' : ''}`} role="gridcell">
                    <div class="cal-day">
                      <div class="cal-day-left">
                        <button type="button" class={`cal-day-num${isToday ? ' is-today' : ''}`} onClick={() => { setSelectedDay(day); setSelectedId(null); }} aria-label={`${dayLabel(day, tz)}, ${dayPosts.length} postingan`} aria-pressed={selectedDay === day}>{Number(day.slice(8, 10))}</button>
                        <span class="cal-day-weekday">{weekday}</span>
                      </div>
                      {dayPosts.length > 0 && <span class="cal-day-count">{dayPosts.length} post</span>}
                    </div>
                    <div class="cal-items">
                      {dayPosts.slice(0, view === 'week' ? 3 : 2).map((p) => {
                        const st = POST_STATUS[p.status] || { label: p.status, tone: 'muted' as const };
                        const uniqPlatforms = [...new Set((p.post_targets || []).map((t) => t.platform))];
                        const plats = uniqPlatforms.map((pl) => platformLabel(pl)).join(', ');
                        const timeLabel = p.scheduled_at ? formatDateTime(p.scheduled_at, tz).split(' ').slice(-1)[0] : '-';
                        return (
                          <button
                            key={p.id}
                            type="button"
                            class={`cal-item tone-${st.tone}${selectedId === p.id ? ' selected' : ''}`}
                            onClick={() => { setSelectedDay(day); setSelectedId(p.id); }}
                            title={captionPreview(p.caption, 80).text}
                          >
                            <span class="row" style="justify-content:space-between;gap:4px">
                              <span class="cal-item-time">{timeLabel}</span>
                              {uniqPlatforms.length > 0 ? (
                                <span class="row" style="gap:3px;flex-wrap:nowrap">
                                  {uniqPlatforms.slice(0, 3).map((pl) => (
                                    <SocialIcon key={pl} platform={pl} size={11} />
                                  ))}
                                </span>
                              ) : null}
                            </span>
                            <span class="cal-item-label">{st.label}{plats ? ` · ${plats}` : ''}</span>
                          </button>
                        );
                      })}
                      {dayPosts.length > (view === 'week' ? 3 : 2) && <button type="button" class="cal-more" onClick={() => { setSelectedDay(day); setSelectedId(null); }}>+{dayPosts.length - (view === 'week' ? 3 : 2)} lainnya</button>}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <aside class="cal-sidebar">
          {selectedDay && <section class="card cal-day-panel workspace-panel" aria-label="Postingan pada tanggal terpilih">
            <h2>{dayLabel(selectedDay, tz)}</h2>
            <p class="small muted">{(byDay.get(selectedDay) ?? []).length} postingan</p>
            <div class="cal-day-posts">
              {(byDay.get(selectedDay) ?? []).map((post) => <button key={post.id} type="button" class={`cal-day-post${selectedId === post.id ? ' selected' : ''}`} onClick={() => setSelectedId(post.id)}>
                <strong>{formatScheduleDisplay(post.scheduled_at, tz)}</strong>
                <span>{captionPreview(post.caption, 90).text || '(Tanpa caption)'}</span>
                <small>{(post.post_targets || []).map((target) => targetDisplayName(target)).join(', ') || 'Belum ada akun target'} · {(POST_STATUS[post.status] || { label: post.status }).label}</small>
              </button>)}
              {(byDay.get(selectedDay) ?? []).length === 0 && <p class="small muted">Belum ada postingan pada tanggal ini.</p>}
            </div>
          </section>}
          <div class="card cal-detail workspace-panel" aria-live="polite">
            <div class="cal-detail-head">
              <h2>Detail postingan</h2>
              <p class="small muted">Klik item di kalender atau daftar draf untuk melihat detail.</p>
            </div>
            {!selected ? (
              <div class="empty-panel">
                <span class="empty-panel-icon"><Icon name="calendar" size={18} /></span>
                <strong>Belum ada postingan dipilih</strong>
                <p>Pilih item di kalender atau daftar draf untuk melihat detail dan aksinya.</p>
              </div>
            ) : (
              <div class="stack" style="gap:10px">
                <div><span class={`badge ${(POST_STATUS[selected.status] || {tone:'muted'}).tone}`}>{(POST_STATUS[selected.status] || {label:selected.status}).label}</span></div>
                <div class="small muted">Jadwal: {formatScheduleDisplay(selected.scheduled_at, tz)}</div>
                {selected.rejection_reason && (
                  <div class="queue-rejection-note" role="status">
                    <strong>Alasan penolakan:</strong> {selected.rejection_reason}
                  </div>
                )}
                <div style="white-space:pre-wrap">{selected.caption || '(Tanpa caption)'}</div>
                <div>
                  <div class="small muted" style="margin-bottom:6px">Target</div>
                  {(selected.post_targets || []).length === 0 ? (
                    <div class="small muted">Belum ada akun target.</div>
                  ) : (
                    <div class="stack" style="gap:6px">
                      {(selected.post_targets || []).map((t) => (
                        <div key={t.id} class="small">
                          <span class="row" style="gap:6px">
                            <SocialIcon platform={t.platform} size={14} />
                            <strong>{targetDisplayName(t)}</strong>
                            <span>— {TARGET_STATUS[t.status]?.label || t.status}</span>
                          </span>
                          {analyticsMetricPills(t) ? <div class="metric-pills">{analyticsMetricPills(t)}</div> : null}
                          {t.last_error ? <div style="color:#b91c1c;margin-top:2px">{t.last_error}</div> : null}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div class="row" style="gap:8px;flex-wrap:wrap">
                  <PostActionButtons
                    post={selected}
                    role={workspaceRole}
                    currentUserId={currentUserId}
                    state={actions}
                  />
                  <Link href="/composer" class="btn">Buat posting baru</Link>
                </div>
              </div>
            )}
          </div>

          <section class="card cal-unscheduled workspace-panel" aria-labelledby="cal-unscheduled-title">
            <div class="cal-unscheduled-head">
              <div>
                <h2 id="cal-unscheduled-title">Draf &amp; Persetujuan</h2>
                <p class="small muted">Belum memiliki jadwal publikasi.</p>
              </div>
              <span class="queue-filter-count">{unscheduledItems.length}</span>
            </div>

            <div class="queue-filters" role="group" aria-label="Filter draf belum dijadwalkan">
              <button
                type="button"
                class={`queue-filter${unscheduledFilter === 'all' ? ' active' : ''}`}
                aria-pressed={unscheduledFilter === 'all'}
                onClick={() => setUnscheduledFilter('all')}
              >
                Semua
              </button>
              <button
                type="button"
                class={`queue-filter${unscheduledFilter === 'draft' ? ' active' : ''}`}
                aria-pressed={unscheduledFilter === 'draft'}
                onClick={() => setUnscheduledFilter('draft')}
              >
                Draf
              </button>
              <button
                type="button"
                class={`queue-filter${unscheduledFilter === 'pending_approval' ? ' active' : ''}`}
                aria-pressed={unscheduledFilter === 'pending_approval'}
                onClick={() => setUnscheduledFilter('pending_approval')}
              >
                Persetujuan
              </button>
            </div>

            {draftsLoading ? (
              <p class="small muted">Memuat draf...</p>
            ) : unscheduledItems.length === 0 ? (
              <div class="empty-panel">
                <span class="empty-panel-icon"><Icon name="composer" size={18} /></span>
                <strong>Belum ada draf</strong>
                <p>Tidak ada draf atau pengajuan tanpa jadwal.</p>
              </div>
            ) : (
              <div class="cal-unscheduled-list">
                {unscheduledItems.map((p) => {
                  const st = POST_STATUS[p.status] || { label: p.status, tone: 'muted' as const };
                  const hints = draftCompletenessHints(p);
                  return (
                    <div
                      key={p.id}
                      class={`cal-unscheduled-item${selectedId === p.id ? ' selected' : ''}`}
                    >
                      <button
                        type="button"
                        class="cal-unscheduled-trigger"
                        onClick={() => setSelectedId(p.id)}
                      >
                        <div class="row" style="justify-content:space-between;gap:6px">
                          <span class={`badge ${st.tone}`}>{st.label}</span>
                          <span class="row" style="gap:4px">
                            {[...new Set((p.post_targets || []).map((t) => t.platform))].slice(0, 4).map((pl) => (
                              <SocialIcon key={pl} platform={pl} size={12} />
                            ))}
                            {p.rejection_reason ? (
                              <span class="badge err">Ditolak</span>
                            ) : null}
                          </span>
                        </div>
                        <div class="cal-unscheduled-caption">{captionPreview(p.caption, 90).text}</div>
                        <div class="small muted">
                          {hints.join(' · ')}
                        </div>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </aside>
      </div>

      <PostActionModals state={actions} tz={tz} />
    </Layout>
  );
}
