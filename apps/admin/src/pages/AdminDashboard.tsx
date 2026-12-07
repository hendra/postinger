import { useState } from 'preact/hooks';
import useSWR from 'swr';
import { FreeLimitsPanel } from '../components/FreeLimitsPanel';
import { LogsTab } from '../components/LogsTab';
import { PostsTab } from '../components/PostsTab';
import { PublisherHealthPanel } from '../components/PublisherHealthPanel';
import { UsersTab } from '../components/UsersTab';
import { api } from '../lib/api';
import { supabase } from '../lib/supabase';

type Stats = {
  total_users?: number;
  total_posts?: number;
  scheduled_posts?: number;
  published_posts?: number;
  failed_posts?: number;
  total_social_accounts?: number;
  total_subscribers?: number;
  emails_sent_30d?: number;
};

export function AdminDashboard() {
  const [tab, setTab] = useState<'posts' | 'users' | 'logs'>('posts');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const stats = useSWR('/v1/admin/stats', (p: string) => api<{ stats: Stats }>(p));

  function handleFeedback(nextMsg: string, nextErr = '') {
    setMsg(nextMsg);
    setErr(nextErr);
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
                <div class="stat-value">
                  {typeof card.value === 'number' ? card.value.toLocaleString('id-ID') : '-'}
                </div>
              )}
            </div>
          ))}
        </section>

        <PublisherHealthPanel />
        <FreeLimitsPanel />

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
              onClick={() => {
                setMsg('');
                setErr('');
                setTab(id);
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'posts' && <PostsTab onFeedback={handleFeedback} />}
        {tab === 'users' && <UsersTab />}
        {tab === 'logs' && <LogsTab />}
      </main>
    </div>
  );
}
