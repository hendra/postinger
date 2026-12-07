import { useMemo, useState } from 'preact/hooks';
import useSWR from 'swr';
import { Link } from 'wouter-preact';
import { Layout } from '../components/Layout';
import { Icon } from '../components/Icon';
import { api } from '../lib/api';
import { formatDateTime, tzConfig } from '../lib/timezone';
import { POST_STATUS, analyticsMetricPills, canCancelPost, captionPreview, platformLabel, targetDisplayName } from '../lib/queue';
import type { Post, Profile } from '../lib/types';

type View = 'month' | 'week';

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
  const { data: meData } = useSWR('/v1/me', (p) => api<{ profile: Profile }>(p));
  const tz = meData?.profile?.timezone || 'Asia/Jakarta';
  const tzLabel = tzConfig(tz).label;
  const today = ymdInTz(new Date(), tz);

  const [view, setView] = useState<View>('month');
  const [anchor, setAnchor] = useState(() => ymdInTz(new Date(), tz));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);

  const range = useMemo(() => rangeFor(view, anchor), [view, anchor]);
  // Expand UTC query window so posts near timezone boundaries are not missed;
  // client-side grouping by user timezone determines the visible day.
  const fromIso = `${addDaysYmd(range.start, -1)}T00:00:00Z`;
  const toIso = `${addDaysYmd(range.end, 1)}T00:00:00Z`;
  const key = `/v1/posts?from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}`;
  const { data, error, isLoading, mutate } = useSWR(key, (p) => api<{ items: Post[] }>(p));
  const items = data?.items ?? [];

  const byDay = useMemo(() => {
    const map = new Map<string, Post[]>();
    for (const p of items) {
      const day = ymdInTz(new Date(p.scheduled_at), tz);
      const arr = map.get(day) ?? [];
      arr.push(p);
      map.set(day, arr);
    }
    for (const arr of map.values()) arr.sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
    return map;
  }, [items, tz]);

  const days = useMemo(() => {
    const out: string[] = [];
    const total = view === 'week' ? 7 : 42;
    for (let i = 0; i < total; i++) out.push(addDaysYmd(range.start, i));
    return out;
  }, [range.start, view]);

  const selected = items.find((p) => p.id === selectedId) ?? null;

  function move(delta: number) {
    if (view === 'week') setAnchor((a) => addDaysYmd(a, delta * 7));
    else {
      const d = new Date(`${startOfMonth(anchor)}T12:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() + delta);
      setAnchor(d.toISOString().slice(0, 10));
    }
  }

  async function cancelSelected() {
    if (!selected) return;
    if (!confirm('Batalkan postingan ini?')) return;
    setCancelBusy(true); setNotice(null);
    try {
      await api(`/v1/posts/${selected.id}`, { method: 'DELETE' });
      setNotice({ tone: 'ok', text: 'Postingan dibatalkan.' });
      setSelectedId(null);
      await mutate();
    } catch (e: any) {
      setNotice({ tone: 'err', text: e?.message || 'Gagal membatalkan postingan.' });
    } finally { setCancelBusy(false); }
  }

  const title = view === 'week'
    ? `${dayLabel(range.start, tz)} – ${dayLabel(addDaysYmd(range.end, -1), tz)}`
    : monthLabel(anchor, tz);

  return (
    <Layout>
      <div class="page-header">
        <div>
          <h1>Kalender</h1>
          <p class="muted">Lihat jadwal posting berdasarkan zona waktu {tzLabel}.</p>
        </div>
        <Link href="/composer" class="btn primary"><span class="icon"><Icon name="plus" size={16} /></span>Buat postingan</Link>
      </div>

      {notice && <div class={`alert ${notice.tone === 'err' ? 'error' : 'ok'}`} style="margin-bottom:16px" role={notice.tone === 'err' ? 'alert' : 'status'}>{notice.text}</div>}
      {error && <div class="alert error" style="margin-bottom:16px" role="alert">{(error as any)?.message || 'Gagal memuat kalender.'}</div>}

      <div class="card cal-toolbar">
        <div class="cal-toolbar-inner">
          <div class="cal-nav">
            <button class="btn" type="button" onClick={() => move(-1)} aria-label={view === 'week' ? 'Minggu sebelumnya' : 'Bulan sebelumnya'}>←</button>
            <button class="btn" type="button" onClick={() => setAnchor(today)}>Hari ini</button>
            <button class="btn" type="button" onClick={() => move(1)} aria-label={view === 'week' ? 'Minggu berikutnya' : 'Bulan berikutnya'}>→</button>
          </div>
          <div class="cal-title-wrap">
            <h2 class="cal-title">{title}</h2>
            <p class="small muted">Zona waktu {tzLabel}</p>
          </div>
          <div class="cal-view-switch" role="group" aria-label="Tampilan kalender">
            <button class={`btn${view === 'month' ? ' primary' : ''}`} type="button" aria-pressed={view === 'month'} onClick={() => setView('month')}>Bulan</button>
            <button class={`btn${view === 'week' ? ' primary' : ''}`} type="button" aria-pressed={view === 'week'} onClick={() => setView('week')}>Minggu</button>
          </div>
        </div>
      </div>

      <div class="cal-layout">
        <div class="card cal-calendar-card">
          {isLoading ? <p class="muted">Memuat kalender...</p> : (
            <div class={`cal-grid ${view === 'week' ? 'week' : 'month'}`} role="grid" aria-label="Kalender posting">
              {['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'].map((d) => <div key={d} class="cal-head" role="columnheader">{d}</div>)}
              {days.map((day) => {
                const dayPosts = byDay.get(day) ?? [];
                const inMonth = day.slice(0, 7) === anchor.slice(0, 7);
                const isToday = day === today;
                const weekday = new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', weekday: 'short' }).format(new Date(`${day}T12:00:00Z`));
                return (
                  <div key={day} class={`cal-cell${!inMonth && view === 'month' ? ' muted-cell' : ''}${isToday ? ' today' : ''}`} role="gridcell">
                    <div class="cal-day">
                      <div class="cal-day-left">
                        <span class={`cal-day-num${isToday ? ' is-today' : ''}`}>{Number(day.slice(8, 10))}</span>
                        <span class="cal-day-weekday">{weekday}</span>
                      </div>
                      {dayPosts.length > 0 && <span class="cal-day-count">{dayPosts.length} post</span>}
                    </div>
                    <div class="cal-items">
                      {dayPosts.map((p) => {
                        const st = POST_STATUS[p.status] || { label: p.status, tone: 'muted' as const };
                        const plats = [...new Set((p.post_targets || []).map((t) => platformLabel(t.platform)))].join(', ');
                        return (
                          <button
                            key={p.id}
                            type="button"
                            class={`cal-item tone-${st.tone}${selectedId === p.id ? ' selected' : ''}`}
                            onClick={() => setSelectedId(p.id)}
                            title={captionPreview(p.caption, 80).text}
                          >
                            <span class="cal-item-time">{formatDateTime(p.scheduled_at, tz).split(' ').slice(-1)[0]}</span>
                            <span class="cal-item-label">{st.label}{plats ? ` · ${plats}` : ''}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div class="card cal-detail" aria-live="polite">
          <div class="cal-detail-head">
            <h2>Detail postingan</h2>
            <p class="small muted">Klik item di kalender untuk melihat detail.</p>
          </div>
          {!selected ? (
            <div class="cal-empty-detail">
              <p class="muted">Belum ada postingan dipilih.</p>
            </div>
          ) : (
            <div class="stack" style="gap:10px">
              <div><span class={`badge ${(POST_STATUS[selected.status] || {tone:'muted'}).tone}`}>{(POST_STATUS[selected.status] || {label:selected.status}).label}</span></div>
              <div class="small muted">Jadwal: {formatDateTime(selected.scheduled_at, tz)}</div>
              <div style="white-space:pre-wrap">{selected.caption || '(Tanpa caption)'}</div>
              <div>
                <div class="small muted" style="margin-bottom:6px">Target</div>
                <div class="stack" style="gap:6px">
                  {(selected.post_targets || []).map((t) => (
                    <div key={t.id} class="small">
                      <strong>{targetDisplayName(t)}</strong> — {(POST_STATUS as any)[t.status]?.label || t.status}
                      {analyticsMetricPills(t) ? <div class="metric-pills">{analyticsMetricPills(t)}</div> : null}
                      {t.last_error ? <div style="color:#b91c1c;margin-top:2px">{t.last_error}</div> : null}
                    </div>
                  ))}
                </div>
              </div>
              <div class="row" style="gap:8px;flex-wrap:wrap">
                {canCancelPost(selected) && <button class="btn danger" type="button" disabled={cancelBusy} onClick={() => void cancelSelected()}>{cancelBusy ? 'Membatalkan...' : 'Batalkan'}</button>}
                <Link href="/composer" class="btn">Buat posting baru</Link>
              </div>
            </div>
          )}
        </div>
      </div>
    </Layout>
  );
}
