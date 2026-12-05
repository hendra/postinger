import { useEffect, useState } from 'preact/hooks';
import useSWR from 'swr';
import { api } from '../lib/api';
import { supabase } from '../lib/supabase';

type Stats = { total_users?: number; total_posts?: number; scheduled_posts?: number; published_posts?: number; failed_posts?: number; total_social_accounts?: number; total_subscribers?: number; emails_sent_30d?: number };
type User = { id: string; email: string; full_name: string | null; role: string; created_at: string };
type Target = { id: string; platform: string; status: string; attempts: number; last_error: string | null; social_accounts?: { account_name: string | null; platform_account_id: string } | null };
type Post = { id: string; user_id: string; caption: string; scheduled_at: string; status: string; created_at: string; finalized_at: string | null; post_targets: Target[] };
type Log = { id: string; created_at: string; [k: string]: unknown };

const POST_STATUS_OPTIONS = [
  { value: '', label: 'Semua status' },
  { value: 'scheduled', label: 'Terjadwal' },
  { value: 'processing', label: 'Diproses' },
  { value: 'published', label: 'Terbit' },
  { value: 'partial_failed', label: 'Sebagian gagal' },
  { value: 'failed', label: 'Gagal' },
  { value: 'cancelled', label: 'Dibatalkan' },
] as const;

const POST_STATUS_LABELS: Record<string, string> = {
  scheduled: 'Terjadwal',
  processing: 'Diproses',
  published: 'Terbit',
  partial_failed: 'Sebagian gagal',
  failed: 'Gagal',
  cancelled: 'Dibatalkan',
};

const TARGET_STATUS_LABELS: Record<string, string> = {
  pending: 'Menunggu',
  processing: 'Diproses',
  published: 'Terbit',
  failed: 'Gagal',
  cancelled: 'Dibatalkan',
};

const PLATFORM_LABELS: Record<string, string> = {
  youtube: 'YouTube',
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
};

function fmt(iso?: string | null) {
  if (!iso) return '-';
  try { return new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }); } catch { return iso; }
}

function shortId(value?: string | null) {
  if (!value) return '-';
  return value.length > 12 ? `${value.slice(0, 8)}…` : value;
}

function statusTone(status: string) {
  if (['published', 'connected', 'sent', 'success'].includes(status)) return 'ok';
  if (['failed', 'partial_failed', 'error'].includes(status)) return 'err';
  if (['scheduled', 'processing', 'pending', 'expired'].includes(status)) return 'warn';
  return 'muted';
}

function statusLabel(status: string, kind: 'post' | 'target' | 'generic' = 'generic') {
  if (kind === 'post') return POST_STATUS_LABELS[status] || status;
  if (kind === 'target') return TARGET_STATUS_LABELS[status] || status;
  return POST_STATUS_LABELS[status] || TARGET_STATUS_LABELS[status] || status;
}

const SENSITIVE_KEY = /token|secret|authorization|cookie|password|signed|signature|refresh/i;

function redactSensitive(value: unknown): unknown {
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

function logSummary(log: Log) {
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

export function AdminDashboard() {
  const [tab, setTab] = useState<'posts' | 'users' | 'logs'>('posts');
  const [postStatus, setPostStatus] = useState('');
  const [q, setQ] = useState('');
  const [qDebounced, setQDebounced] = useState('');
  const [logType, setLogType] = useState<'publish' | 'email'>('publish');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [retryingId, setRetryingId] = useState<string | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => setQDebounced(q.trim()), 300);
    return () => window.clearTimeout(t);
  }, [q]);

  const stats = useSWR('/v1/admin/stats', (p: string) => api<{ stats: Stats }>(p));
  const posts = useSWR(`/v1/admin/posts?limit=50${postStatus ? `&status=${postStatus}` : ''}`, (p: string) => api<{ posts: Post[] }>(p));
  const users = useSWR(tab === 'users' ? `/v1/admin/users?limit=50${qDebounced ? `&q=${encodeURIComponent(qDebounced)}` : ''}` : null, (p: string) => api<{ users: User[] }>(p));
  const logs = useSWR(tab === 'logs' ? `/v1/admin/logs?type=${logType}&limit=50` : null, (p: string) => api<{ logs: Log[] }>(p));

  async function retry(id: string) {
    if (retryingId) return;
    setMsg(''); setErr(''); setRetryingId(id);
    try {
      const r = await api<{ reset: number }>(`/v1/admin/posts/${id}/retry`, { method: 'POST' });
      setMsg(r.reset > 0 ? `Retry dimulai untuk ${r.reset} target gagal.` : 'Tidak ada target gagal yang perlu di-retry.');
      await posts.mutate();
    } catch (e: any) {
      setErr(e?.message || 'Gagal memulai retry.');
    } finally {
      setRetryingId(null);
    }
  }

  async function logout() {
    await supabase.auth.signOut();
    window.location.href = '/signin';
  }

  const s = stats.data?.stats ?? {};
  const statCards = [
    { label: 'Total pengguna', value: s.total_users, tone: '' },
    { label: 'Total post', value: s.total_posts, tone: '' },
    { label: 'Terjadwal', value: s.scheduled_posts, tone: '' },
    { label: 'Terbit', value: s.published_posts, tone: '' },
    { label: 'Gagal/parsial', value: s.failed_posts, tone: (s.failed_posts ?? 0) > 0 ? 'warn' : '' },
    { label: 'Akun sosial', value: s.total_social_accounts, tone: '' },
  ] as const;

  const postItems = posts.data?.posts ?? [];
  const userItems = users.data?.users ?? [];
  const logItems = logs.data?.logs ?? [];

  return (
    <div class="admin-shell">
      <a class="skip-link" href="#admin-main">Lewati ke konten</a>
      <header class="topbar">
        <div class="topbar-title">
          <div class="brand-mark" aria-label="Postinger" style="margin:0">
            <span class="brand-dot" aria-hidden="true"></span>
            <span>Postinger</span>
          </div>
          <div>
            <h1>Admin</h1>
            <p class="small">Panel operasional untuk memantau posting dan akun</p>
          </div>
        </div>
        <button class="btn ghost" type="button" onClick={() => void logout()}>Keluar</button>
      </header>

      <main id="admin-main" class="main" tabIndex={-1}>
        <div class="page-intro">
          <p class="muted">Pantau kesehatan operasional Postinger. Data bersifat ringkas dan tindakan dibatasi agar aman.</p>
        </div>

        <div aria-live="polite" class="sr-only">{msg || err || ''}</div>
        {msg && <div class="alert ok" role="status">{msg}</div>}
        {err && <div class="alert error" role="alert">{err}</div>}

        {stats.error && (
          <div class="state-error" role="alert">
            <div>
              <strong>Gagal memuat statistik</strong>
              <p>{(stats.error as any)?.message || 'Terjadi masalah saat mengambil ringkasan operasional.'}</p>
            </div>
            <button class="btn" type="button" onClick={() => void stats.mutate()}>Coba lagi</button>
          </div>
        )}

        <section aria-label="Ringkasan operasional" class="stats-grid">
          {statCards.map((card) => (
            <div class={`stat-card ${card.tone ? `tone-${card.tone}` : ''}`} key={card.label}>
              <div class="stat-label">{card.label}</div>
              {stats.isLoading && !stats.data ? (
                <div class="stat-skeleton" aria-hidden="true"></div>
              ) : (
                <div class="stat-value">{typeof card.value === 'number' ? card.value.toLocaleString('id-ID') : '-'}</div>
              )}
            </div>
          ))}
        </section>

        <section class="panel" style="margin-bottom:16px" aria-label="Konfigurasi limit paket gratis">
          <div class="panel-header">
            <div>
              <h2>Limit Paket Gratis (aktif)</h2>
              <p class="small">Konfigurasi dibaca dari kode/deploy saat ini. Batas internal Postinger tidak menggantikan batas resmi platform.</p>
            </div>
          </div>
          <div class="table-wrap" tabIndex={0}>
            <table>
              <thead><tr><th>Platform</th><th>Maks akun/user</th><th>Batas publikasi/akun/hari</th><th>Jadwal bulanan</th></tr></thead>
              <tbody>
                <tr><td>YouTube</td><td>3</td><td>2</td><td>Tanpa batas</td></tr>
                <tr><td>Instagram</td><td>3</td><td>5</td><td>Tanpa batas</td></tr>
                <tr><td>Facebook</td><td>3</td><td>5</td><td>Tanpa batas</td></tr>
                <tr><td>TikTok</td><td>3</td><td>3</td><td>Tanpa batas</td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <div class="tabs" role="tablist" aria-label="Bagian admin">
          {([
            ['posts', 'Postingan'],
            ['users', 'Pengguna'],
            ['logs', 'Log'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              id={`tab-${id}`}
              role="tab"
              type="button"
              aria-selected={tab === id}
              aria-controls={`panel-${id}`}
              class="tab-btn"
              onClick={() => { setMsg(''); setErr(''); setTab(id); }}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'posts' && (
          <section class="panel" id="panel-posts" role="tabpanel" aria-labelledby="tab-posts">
            <div class="panel-header">
              <div>
                <h2>Postingan</h2>
                <p class="small">Pantau status posting, target platform, dan retry yang gagal.</p>
              </div>
              <div class="panel-actions">
                <label class="control control-inline" for="post-status-filter">
                  <span>Status</span>
                  <select id="post-status-filter" class="select-input" value={postStatus} onChange={(e) => setPostStatus((e.target as HTMLSelectElement).value)}>
                    {POST_STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </label>
              </div>
            </div>

            {posts.error && (
              <div class="state-error" role="alert">
                <div><strong>Gagal memuat postingan</strong><p>{(posts.error as any)?.message || 'Coba muat ulang daftar postingan.'}</p></div>
                <button class="btn" type="button" onClick={() => void posts.mutate()}>Coba lagi</button>
              </div>
            )}

            {posts.isLoading && !posts.data ? <div class="state-box" role="status">Memuat postingan...</div> : (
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
                      const preview = caption ? (caption.length > 90 ? `${caption.slice(0, 90)}…` : caption) : '(Tanpa caption)';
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
                                <div class="small" style="margin-top:8px;white-space:pre-wrap;overflow-wrap:anywhere;color:#3f3f4f">{caption}</div>
                              </details>
                            )}
                          </td>
                          <td>
                            <span class={`badge ${statusTone(p.status)}`}>{statusLabel(p.status, 'post')}</span>
                          </td>
                          <td>
                            <div class="target-list">
                              {(p.post_targets || []).length === 0 ? <span class="small">Tidak ada target.</span> : (p.post_targets || []).map((t) => (
                                <div key={t.id} class="target-item">
                                  <div class="target-head">
                                    <span class="small" style="font-weight:700;color:#3f3f4f">{PLATFORM_LABELS[t.platform] || t.platform}</span>
                                    <span class={`badge ${statusTone(t.status)}`}>{statusLabel(t.status, 'target')}</span>
                                  </div>
                                  <div class="small">Percobaan: {t.attempts ?? 0}</div>
                                  {t.last_error ? <div class="error-text">{t.last_error}</div> : null}
                                </div>
                              ))}
                            </div>
                          </td>
                          <td>
                            {canRetry ? (
                              <button class="btn sm" type="button" disabled={isRetrying} aria-busy={isRetrying} onClick={() => void retry(p.id)}>
                                {isRetrying ? 'Memproses...' : 'Retry gagal'}
                              </button>
                            ) : <span class="small muted">-</span>}
                          </td>
                        </tr>
                      );
                    })}
                    {postItems.length === 0 && (
                      <tr>
                        <td colSpan={6} class="empty-cell">
                          {postStatus ? 'Tidak ada postingan untuk filter status ini.' : 'Belum ada postingan.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {tab === 'users' && (
          <section class="panel" id="panel-users" role="tabpanel" aria-labelledby="tab-users">
            <div class="panel-header">
              <div>
                <h2>Pengguna</h2>
                <p class="small">Cari pengguna berdasarkan nama atau email.</p>
              </div>
              <div class="panel-actions">
                <label class="control control-inline" for="user-search">
                  <span>Cari pengguna</span>
                  <input id="user-search" class="search-input" type="search" placeholder="Nama atau email..." value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
                </label>
              </div>
            </div>

            {users.error && (
              <div class="state-error" role="alert">
                <div><strong>Gagal memuat pengguna</strong><p>{(users.error as any)?.message || 'Coba muat ulang daftar pengguna.'}</p></div>
                <button class="btn" type="button" onClick={() => void users.mutate()}>Coba lagi</button>
              </div>
            )}

            {users.isLoading && !users.data ? <div class="state-box" role="status">Memuat pengguna...</div> : (
              <div class="table-wrap" tabIndex={0} aria-label="Tabel pengguna, dapat digeser secara horizontal">
                <table>
                  <thead>
                    <tr>
                      <th>Nama</th>
                      <th>Email</th>
                      <th>Role</th>
                      <th>Dibuat</th>
                    </tr>
                  </thead>
                  <tbody>
                    {userItems.map((u) => (
                      <tr key={u.id}>
                        <td>{u.full_name || <span class="muted">(Tanpa nama)</span>}</td>
                        <td style="overflow-wrap:anywhere">{u.email || '-'}</td>
                        <td><span class={`badge ${u.role === 'admin' ? 'warn' : 'muted'}`}>{u.role === 'admin' ? 'Admin' : 'User'}</span></td>
                        <td>{fmt(u.created_at)}</td>
                      </tr>
                    ))}
                    {userItems.length === 0 && (
                      <tr>
                        <td colSpan={4} class="empty-cell">
                          {qDebounced ? `Tidak ada pengguna untuk pencarian "${qDebounced}".` : 'Belum ada pengguna.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {tab === 'logs' && (
          <section class="panel" id="panel-logs" role="tabpanel" aria-labelledby="tab-logs">
            <div class="panel-header">
              <div>
                <h2>Log</h2>
                <p class="small">Lihat log publish dan email. Data sensitif disembunyikan.</p>
              </div>
              <div class="panel-actions">
                <label class="control control-inline" for="log-type">
                  <span>Jenis log</span>
                  <select id="log-type" class="select-input" value={logType} onChange={(e) => setLogType((e.target as HTMLSelectElement).value as 'publish' | 'email')}>
                    <option value="publish">Publish logs</option>
                    <option value="email">Email logs</option>
                  </select>
                </label>
              </div>
            </div>

            {logs.error && (
              <div class="state-error" role="alert">
                <div><strong>Gagal memuat log</strong><p>{(logs.error as any)?.message || 'Coba muat ulang log.'}</p></div>
                <button class="btn" type="button" onClick={() => void logs.mutate()}>Coba lagi</button>
              </div>
            )}

            {logs.isLoading && !logs.data ? <div class="state-box" role="status">Memuat log...</div> : (
              <div class="table-wrap" tabIndex={0} aria-label="Tabel log, dapat digeser secara horizontal">
                <table>
                  <thead>
                    <tr>
                      <th>Waktu</th>
                      <th>Detail</th>
                    </tr>
                  </thead>
                  <tbody>
                    {logItems.map((l) => {
                      const summary = logSummary(l);
                      const safe = redactSensitive(l);
                      return (
                        <tr key={l.id}>
                          <td class="small" style="white-space:nowrap">{fmt(l.created_at as string)}</td>
                          <td class="log-detail">
                            {summary.length > 0 ? (
                              <div class="log-meta">
                                {summary.map(([k, v]) => (
                                  <span key={k} class="badge muted" title={v}>{k}: {v.length > 60 ? `${v.slice(0, 60)}…` : v}</span>
                                ))}
                              </div>
                            ) : <div class="small muted" style="margin-bottom:8px">Tidak ada ringkasan field.</div>}
                            <details class="details-block">
                              <summary>Lihat payload aman</summary>
                              <pre class="json-preview">{JSON.stringify(safe, null, 2)}</pre>
                            </details>
                          </td>
                        </tr>
                      );
                    })}
                    {logItems.length === 0 && (
                      <tr>
                        <td colSpan={2} class="empty-cell">Tidak ada log {logType === 'publish' ? 'publish' : 'email'}.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
