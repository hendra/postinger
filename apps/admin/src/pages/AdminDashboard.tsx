import { useState } from 'preact/hooks';
import useSWR from 'swr';
import { api } from '../lib/api';
import { supabase } from '../lib/supabase';

type Stats = { total_users?: number; total_posts?: number; scheduled_posts?: number; published_posts?: number; failed_posts?: number; total_social_accounts?: number; total_subscribers?: number; emails_sent_30d?: number };
type User = { id: string; email: string; full_name: string | null; role: string; created_at: string };
type Target = { id: string; platform: string; status: string; attempts: number; last_error: string | null; social_accounts?: { account_name: string | null; platform_account_id: string } | null };
type Post = { id: string; user_id: string; caption: string; scheduled_at: string; status: string; created_at: string; finalized_at: string | null; post_targets: Target[] };
type Log = { id: string; created_at: string; [k: string]: unknown };

function fmt(iso?: string | null) { if (!iso) return '-'; try { return new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }); } catch { return iso; } }
const badgeCls: Record<string, string> = { published: 'ok', connected: 'ok', sent: 'ok', failed: 'err', partial_failed: 'err', error: 'err', cancelled: 'muted', scheduled: 'warn', pending: 'warn', processing: 'warn' };

export function AdminDashboard() {
  const [tab, setTab] = useState<'posts' | 'users' | 'logs'>('posts');
  const [q, setQ] = useState('');
  const [postStatus, setPostStatus] = useState('');
  const [logType, setLogType] = useState<'publish' | 'email'>('publish');
  const [msg, setMsg] = useState('');

  const stats = useSWR('/v1/admin/stats', (p: string) => api<{ stats: Stats }>(p));
  const users = useSWR(tab === 'users' ? `/v1/admin/users?q=${encodeURIComponent(q)}&limit=20` : null, (p: string) => api<{ users: User[] }>(p));
  const posts = useSWR(tab === 'posts' ? `/v1/admin/posts?limit=20${postStatus ? `&status=${postStatus}` : ''}` : null, (p: string) => api<{ posts: Post[] }>(p));
  const logs = useSWR(tab === 'logs' ? `/v1/admin/logs?type=${logType}&limit=50` : null, (p: string) => api<{ logs: Log[] }>(p));

  async function retry(id: string) {
    setMsg('');
    try { await api(`/v1/admin/posts/${id}/retry`, { method: 'POST' }); setMsg('Postingan di-reset untuk dicoba ulang.'); posts.mutate(); stats.mutate(); }
    catch (e: any) { setMsg(e.message); }
  }
  async function logout() { await supabase.auth.signOut(); window.location.href = '/signin'; }

  const s = stats.data?.stats || {};

  return (
    <div>
      <div style="background:#fff;border-bottom:1px solid var(--line);padding:16px 24px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
        <div><strong style="font-size:20px">Postinger Admin</strong><div class="small">Panel operasional</div></div>
        <button class="btn ghost" onClick={logout}>Keluar</button>
      </div>

      <div class="main" style="max-width:1200px">
        {msg && <div class="alert ok" style="margin-bottom:16px">{msg}</div>}
        <div class="grid-3" style="margin-bottom:20px">
          {[
            ['Total Pengguna', s.total_users], ['Total Post', s.total_posts], ['Terjadwal', s.scheduled_posts],
            ['Terbit', s.published_posts], ['Gagal/Parsial', s.failed_posts], ['Akun Sosial', s.total_social_accounts],
          ].map(([label, val]) => (
            <div class="card" key={String(label)}><div class="small">{label}</div><div style="font-size:28px;font-weight:800">{val ?? '-'}</div></div>
          ))}
        </div>

        <div class="row" style="margin-bottom:16px">
          {(['posts', 'users', 'logs'] as const).map((t) => (
            <button key={t} class={`btn ${tab === t ? 'primary' : ''}`} onClick={() => setTab(t)}>{t === 'posts' ? 'Postingan' : t === 'users' ? 'Pengguna' : 'Log'}</button>
          ))}
        </div>

        {tab === 'posts' && (
          <div class="card">
            <div class="row" style="justify-content:space-between;margin-bottom:12px">
              <h2>Postingan</h2>
              <select value={postStatus} onChange={(e) => setPostStatus((e.target as HTMLSelectElement).value)} style="width:auto">
                <option value="">Semua status</option>
                {['scheduled','processing','published','partial_failed','failed','cancelled'].map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            {posts.isLoading ? <p class="muted">Memuat...</p> : (
              <table>
                <thead><tr><th>Waktu</th><th>User</th><th>Caption</th><th>Status</th><th>Target</th><th></th></tr></thead>
                <tbody>
                  {(posts.data?.posts ?? []).map((p) => (
                    <tr key={p.id}>
                      <td><div>{fmt(p.scheduled_at)}</div><div class="small">{p.id.slice(0, 8)}</div></td>
                      <td class="small">{p.user_id.slice(0, 8)}</td>
                      <td>{(p.caption || '').slice(0, 60) || '(Tanpa caption)'}</td>
                      <td><span class={`badge ${badgeCls[p.status] || 'muted'}`}>{p.status}</span></td>
                      <td>
                        <div class="stack" style="gap:4px">
                          {(p.post_targets || []).map((t) => (
                            <div key={t.id} class="small">
                              <span class={`badge ${badgeCls[t.status] || 'muted'}`}>{t.platform}:{t.status}</span>
                              {t.last_error ? <div style="color:#991b1b">{t.last_error.slice(0, 80)}</div> : null}
                            </div>
                          ))}
                        </div>
                      </td>
                      <td>{['failed','partial_failed'].includes(p.status) && <button class="btn" onClick={() => retry(p.id)}>Retry</button>}</td>
                    </tr>
                  ))}
                  {(posts.data?.posts ?? []).length === 0 && <tr><td colSpan={6} class="muted">Tidak ada postingan.</td></tr>}
                </tbody>
              </table>
            )}
          </div>
        )}

        {tab === 'users' && (
          <div class="card">
            <div class="row" style="justify-content:space-between;margin-bottom:12px">
              <h2>Pengguna</h2>
              <input placeholder="Cari email/nama..." value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} style="width:260px" />
            </div>
            {users.isLoading ? <p class="muted">Memuat...</p> : (
              <table>
                <thead><tr><th>Nama</th><th>Email</th><th>Role</th><th>Dibuat</th></tr></thead>
                <tbody>
                  {(users.data?.users ?? []).map((u) => (
                    <tr key={u.id}><td>{u.full_name || '-'}</td><td>{u.email}</td><td><span class="badge muted">{u.role}</span></td><td>{fmt(u.created_at)}</td></tr>
                  ))}
                  {(users.data?.users ?? []).length === 0 && <tr><td colSpan={4} class="muted">Tidak ada pengguna.</td></tr>}
                </tbody>
              </table>
            )}
          </div>
        )}

        {tab === 'logs' && (
          <div class="card">
            <div class="row" style="justify-content:space-between;margin-bottom:12px">
              <h2>Log</h2>
              <select value={logType} onChange={(e) => setLogType((e.target as HTMLSelectElement).value as any)} style="width:auto">
                <option value="publish">Publish logs</option>
                <option value="email">Email logs</option>
              </select>
            </div>
            {logs.isLoading ? <p class="muted">Memuat...</p> : (
              <table>
                <thead><tr><th>Waktu</th><th>Detail</th></tr></thead>
                <tbody>
                  {(logs.data?.logs ?? []).map((l) => (
                    <tr key={l.id}><td class="small">{fmt(l.created_at as string)}</td><td class="small"><pre style="margin:0;white-space:pre-wrap;word-break:break-word">{JSON.stringify(l, null, 2)}</pre></td></tr>
                  ))}
                  {(logs.data?.logs ?? []).length === 0 && <tr><td colSpan={2} class="muted">Tidak ada log.</td></tr>}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
