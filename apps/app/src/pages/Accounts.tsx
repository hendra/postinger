import { useEffect, useState } from 'preact/hooks';
import useSWR from 'swr';
import { useSearch } from 'wouter-preact';
import { Layout } from '../components/Layout';
import { api } from '../lib/api';
import type { Platform, SocialAccount } from '../lib/types';

const PLATFORMS: { id: Platform; label: string; hint: string }[] = [
  { id: 'youtube', label: 'YouTube', hint: 'Channel video' },
  { id: 'instagram', label: 'Instagram', hint: 'Akun profesional' },
  { id: 'facebook', label: 'Facebook', hint: 'Halaman Facebook' },
  { id: 'tiktok', label: 'TikTok', hint: 'Akun TikTok' },
];

const statusLabel: Record<string, string> = {
  connected: 'Terhubung', expired: 'Kedaluwarsa', error: 'Error', pending: 'Pending', revoked: 'Dicabut',
};
const statusClass: Record<string, string> = {
  connected: 'ok', expired: 'warn', error: 'err', pending: 'warn', revoked: 'muted',
};

export function Accounts() {
  const search = useSearch();
  const params = new URLSearchParams(search);
  const connectGroup = params.get('connect_group');
  const connected = params.get('connected');
  const oauthError = params.get('error');

  const { data, error, isLoading, mutate } = useSWR('/v1/social-accounts', (p) => api<{ accounts: SocialAccount[] }>(p));
  const [pending, setPending] = useState<SocialAccount[]>([]);
  const [msg, setMsg] = useState('');
  const [msgKind, setMsgKind] = useState<'ok' | 'error'>('ok');

  useEffect(() => {
    if (connected) {
      setMsgKind('ok');
      setMsg(`Akun ${connected} berhasil terhubung.`);
    }
    if (oauthError) {
      const map: Record<string, string> = {
        no_accounts: 'Tidak ada akun yang bisa dihubungkan. Pastikan akun profesional/halaman tersedia dan izin diberikan.',
        oauth_denied: 'Izin akses ditolak. Silakan coba lagi dan setujui izin yang diminta.',
        oauth_state_invalid: 'Sesi koneksi tidak valid atau kedaluwarsa. Silakan coba lagi.',
        oauth_exchange_failed: 'Gagal menyelesaikan koneksi akun. Silakan coba lagi.',
        quota_exceeded: 'Batas akun untuk platform ini sudah tercapai.',
      };
      setMsgKind('error');
      setMsg(map[oauthError] ?? `Gagal menghubungkan akun: ${oauthError}`);
    }
  }, [connected, oauthError]);

  useEffect(() => {
    if (!connectGroup) return;
    api<{ accounts: SocialAccount[] }>(`/v1/social-accounts?status=pending&group=${encodeURIComponent(connectGroup)}`)
      .then((r) => setPending(r.accounts))
      .catch((e) => { setMsgKind('error'); setMsg(e.message); });
  }, [connectGroup]);

  async function connect(platform: Platform) {
    setMsg('');
    try {
      const r = await api<{ url: string }>(`/v1/social-accounts/connect/${platform}`);
      window.location.href = r.url;
    } catch (e: any) { setMsgKind('error'); setMsg(e.message); }
  }

  async function activate(id: string) {
    setMsg('');
    try {
      await api(`/v1/social-accounts/${id}/activate`, { method: 'POST' });
      setPending([]);
      setMsgKind('ok');
      setMsg('Akun berhasil dipilih dan dihubungkan.');
      mutate();
      window.history.replaceState({}, '', '/accounts');
    } catch (e: any) { setMsgKind('error'); setMsg(e.message); }
  }

  async function revoke(id: string) {
    if (!confirm('Cabut koneksi akun ini?')) return;
    setMsg('');
    try {
      await api(`/v1/social-accounts/${id}`, { method: 'DELETE' });
      mutate();
    } catch (e: any) { setMsgKind('error'); setMsg(e.message); }
  }

  const accounts = data?.accounts ?? [];
  const connectedPlatforms = new Set(accounts.map((a) => a.platform));

  return (
    <Layout>
      <div class="page-header">
        <div>
          <h1>Akun Sosial</h1>
          <p class="muted">Hubungkan akun tujuan agar bisa menjadwalkan dan menerbitkan posting.</p>
        </div>
      </div>

      {msg && <div class={`alert ${msgKind}`} style="margin-bottom:16px">{msg}</div>}
      {error && <div class="alert error" style="margin-bottom:16px">{(error as any).message}</div>}

      {pending.length > 0 && (
        <div class="card" style="margin-bottom:16px">
          <div class="section-head">
            <div>
              <h2>Pilih akun yang akan dihubungkan</h2>
              <p class="muted small">Kami menemukan beberapa akun. Pilih satu untuk paket Gratis.</p>
            </div>
          </div>
          <div class="list" style="margin-top:14px">
            {pending.map((a) => (
              <div class="item row" style="justify-content:space-between" key={a.id}>
                <div class="account-main">
                  {a.avatar_url ? <img src={a.avatar_url} alt="" class="account-avatar" /> : <div class="account-avatar" />}
                  <div>
                    <div class="account-name">{a.account_name || a.platform_account_id}</div>
                    <div class="account-sub">{a.platform}</div>
                  </div>
                </div>
                <button class="btn primary" onClick={() => activate(a.id)}>Pilih akun ini</button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div class="card" style="margin-bottom:16px">
        <div class="section-head">
          <div>
            <h2>Hubungkan platform</h2>
            <p class="muted small">Paket gratis mendukung 1 akun per platform.</p>
          </div>
        </div>
        <div class="accounts-grid">
          {PLATFORMS.map((p) => {
            const isConnected = connectedPlatforms.has(p.id);
            return (
              <div class={`platform-card ${isConnected ? 'connected' : ''}`} key={p.id}>
                <div class="platform-meta">
                  <div class="platform-name">{p.label}</div>
                  <div class="small muted">{isConnected ? 'Sudah terhubung' : p.hint}</div>
                </div>
                <button class={`btn ${isConnected ? '' : 'primary'}`} onClick={() => connect(p.id)} disabled={isConnected}>
                  {isConnected ? 'Terhubung' : 'Hubungkan'}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <div class="card">
        <div class="section-head">
          <div>
            <h2>Akun terhubung</h2>
            <p class="muted small">Kelola akun yang aktif untuk penjadwalan posting.</p>
          </div>
        </div>
        {isLoading ? <p class="muted" style="margin-top:12px">Memuat...</p> : accounts.length === 0 ? (
          <div class="empty" style="margin-top:14px">
            <strong>Belum ada akun terhubung</strong>
            <p class="muted small" style="margin:6px 0 0">Hubungkan platform di atas untuk mulai menjadwalkan posting.</p>
          </div>
        ) : (
          <div style="margin-top:14px">
            {accounts.map((a) => (
              <div class="account-row" key={a.id}>
                <div class="account-main">
                  {a.avatar_url ? <img src={a.avatar_url} alt="" class="account-avatar" /> : <div class="account-avatar" />}
                  <div>
                    <div class="account-name">{a.account_name || a.platform_account_id}</div>
                    <div class="account-sub">{a.platform} · <span class={`badge ${statusClass[a.status] || 'muted'}`}>{statusLabel[a.status] || a.status}</span></div>
                  </div>
                </div>
                <button class="btn danger" onClick={() => revoke(a.id)}>Cabut</button>
              </div>
            ))}
          </div>
        )}
      </div>
    </Layout>
  );
}
