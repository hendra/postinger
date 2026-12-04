import { useEffect, useState } from 'preact/hooks';
import useSWR from 'swr';
import { useSearch } from 'wouter-preact';
import { Layout } from '../components/Layout';
import { api } from '../lib/api';
import type { Platform, SocialAccount } from '../lib/types';

const PLATFORMS: { id: Platform; label: string }[] = [
  { id: 'youtube', label: 'YouTube' },
  { id: 'instagram', label: 'Instagram' },
  { id: 'facebook', label: 'Facebook' },
  { id: 'tiktok', label: 'TikTok' },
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
          <p class="muted">Hubungkan satu akun per platform untuk mulai menjadwalkan posting.</p>
        </div>
      </div>

      {msg && <div class={`alert ${msgKind}`} style="margin-bottom:16px">{msg}</div>}
      {error && <div class="alert error" style="margin-bottom:16px">{(error as any).message}</div>}

      {pending.length > 0 && (
        <div class="card" style="margin-bottom:16px">
          <h2>Pilih akun yang akan dihubungkan</h2>
          <p class="muted">Kami menemukan beberapa akun. Pilih satu untuk paket Gratis.</p>
          <div class="list" style="margin-top:12px">
            {pending.map((a) => (
              <div class="item row" style="justify-content:space-between" key={a.id}>
                <div class="row">
                  {a.avatar_url && <img src={a.avatar_url} alt="" width="36" height="36" style="border-radius:50%" />}
                  <div><strong>{a.account_name || a.platform_account_id}</strong><div class="small">{a.platform}</div></div>
                </div>
                <button class="btn primary" onClick={() => activate(a.id)}>Pilih</button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div class="card" style="margin-bottom:16px">
        <h2>Hubungkan platform</h2>
        <p class="muted small" style="margin-top:4px">Paket gratis mendukung 1 akun per platform.</p>
        <div class="row" style="margin-top:12px">
          {PLATFORMS.map((p) => {
            const isConnected = connectedPlatforms.has(p.id);
            return (
              <button class="btn" key={p.id} onClick={() => connect(p.id)} disabled={isConnected}>
                {isConnected ? `${p.label} terhubung` : `Hubungkan ${p.label}`}
              </button>
            );
          })}
        </div>
      </div>

      <div class="card">
        <h2>Akun terhubung</h2>
        {isLoading ? <p class="muted">Memuat...</p> : accounts.length === 0 ? <p class="muted">Belum ada akun terhubung.</p> : (
          <table style="margin-top:12px">
            <thead><tr><th>Platform</th><th>Nama Akun</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.id}>
                  <td>{a.platform}</td>
                  <td><div class="row">{a.avatar_url && <img src={a.avatar_url} alt="" width="28" height="28" style="border-radius:50%" />}<span>{a.account_name || a.platform_account_id}</span></div></td>
                  <td><span class={`badge ${statusClass[a.status] || 'muted'}`}>{statusLabel[a.status] || a.status}</span></td>
                  <td><button class="btn danger" onClick={() => revoke(a.id)}>Cabut</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </Layout>
  );
}
