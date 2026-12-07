import { useEffect, useState } from 'preact/hooks';
import useSWR from 'swr';
import { useSearch } from 'wouter-preact';
import { Layout } from '../components/Layout';
import { Icon } from '../components/Icon';
import { api } from '../lib/api';
import type { Platform, SocialAccount } from '../lib/types';

const PLATFORMS: { id: Platform; label: string; hint: string }[] = [
  { id: 'youtube', label: 'YouTube', hint: 'Channel video' },
  { id: 'instagram', label: 'Instagram', hint: 'Akun profesional' },
  { id: 'facebook', label: 'Facebook', hint: 'Halaman Facebook' },
  { id: 'tiktok', label: 'TikTok', hint: 'Akun TikTok' },
  { id: 'threads', label: 'Threads', hint: 'Profil Threads' },
  { id: 'pinterest', label: 'Pinterest', hint: 'Akun Pinterest' },
];

const statusLabel: Record<string, string> = {
  connected: 'Terhubung', expired: 'Perlu hubungkan ulang', error: 'Bermasalah', pending: 'Menunggu dipilih', revoked: 'Dicabut',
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
  const [revokeTarget, setRevokeTarget] = useState<SocialAccount | null>(null);
  const [revokeBusy, setRevokeBusy] = useState(false);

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
      await mutate();
      window.history.replaceState({}, '', '/accounts');
    } catch (e: any) { setMsgKind('error'); setMsg(e.message); }
  }

  async function confirmRevoke() {
    if (!revokeTarget) return;
    setRevokeBusy(true);
    setMsg('');
    try {
      await api(`/v1/social-accounts/${revokeTarget.id}`, { method: 'DELETE' });
      setMsgKind('ok');
      setMsg('Koneksi akun dicabut.');
      setRevokeTarget(null);
      await mutate();
    } catch (e: any) {
      setMsgKind('error');
      setMsg(e.message || 'Gagal mencabut koneksi akun.');
    } finally {
      setRevokeBusy(false);
    }
  }

  const accounts = data?.accounts ?? [];


  return (
    <Layout>
      <div class="page-header">
        <div>
          <h1><span class="heading-icon"><Icon name="accounts" size={24} /></span>Akun sosial</h1>
          <p class="muted">Hubungkan akun tujuan agar bisa menjadwalkan dan menerbitkan posting.</p>
        </div>
      </div>

      <div aria-live="polite" class="sr-live">{msg}</div>
      {msg && <div class={`alert ${msgKind}`} style="margin-bottom:16px" role={msgKind === 'error' ? 'alert' : 'status'}>{msg}</div>}
      {error && <div class="alert error" style="margin-bottom:16px" role="alert">{(error as any).message || 'Gagal memuat akun sosial.'}</div>}

      {pending.length > 0 && (
        <div class="card" style="margin-bottom:16px">
          <div class="section-head">
            <div>
              <h2>Pilih akun yang akan dihubungkan</h2>
              <p class="muted small">Kami menemukan beberapa akun. Pilih satu akun untuk dihubungkan sekarang. Akun yang tidak dipilih tidak akan dihubungkan.</p>
            </div>
          </div>
          <div class="list" style="margin-top:14px">
            {pending.map((a) => (
              <div class="item row" style="justify-content:space-between" key={a.id}>
                <div class="account-main">
                  {a.avatar_url ? <img src={a.avatar_url} alt="" class="account-avatar" /> : <div class="account-avatar" aria-hidden="true" />}
                  <div style="min-width:0">
                    <div class="account-name" style="overflow-wrap:anywhere">{a.account_name || a.platform_account_id}</div>
                    <div class="account-sub">{a.platform} · <span class={`badge ${statusClass[a.status] || 'muted'}`}>{statusLabel[a.status] || a.status}</span></div>
                  </div>
                </div>
                <button class="btn primary" type="button" onClick={() => activate(a.id)}>Pilih akun ini</button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div class="card" style="margin-bottom:16px">
        <div class="section-head">
          <div>
            <h2>Hubungkan platform</h2>
            <p class="muted small">Paket Gratis mendukung hingga 3 akun per platform (batas terpisah per platform). Kamu akan diarahkan ke halaman izin resmi platform.</p>
          </div>
        </div>
        <div class="accounts-grid">
          {PLATFORMS.map((p) => {
            const count = accounts.filter((a) => a.platform === p.id).length;
            const limit = 3;
            const isFull = count >= limit;
            return (
              <div class={`platform-card ${count > 0 ? 'connected' : ''}`} key={p.id}>
                <div class="platform-meta">
                  <div class="platform-name">{p.label}</div>
                  <div class="small muted">{count}/{limit} akun terhubung · {p.hint}</div>
                </div>
                <button class={`btn ${isFull ? '' : 'primary'}`} type="button" onClick={() => connect(p.id)} disabled={isFull} title={isFull ? 'Batas akun platform ini sudah tercapai.' : undefined}>
                  {isFull ? 'Batas tercapai' : count > 0 ? 'Tambah akun' : 'Hubungkan'}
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
        {isLoading ? <p class="muted" style="margin-top:12px">Memuat akun...</p> : accounts.length === 0 ? (
          <div class="empty" style="margin-top:14px">
            <strong>Belum ada akun terhubung</strong>
            <p class="muted small" style="margin:6px 0 0">Hubungkan platform di atas untuk mulai menjadwalkan posting.</p>
          </div>
        ) : (
          <div style="margin-top:14px">
            {accounts.map((a) => (
              <div class="account-row" key={a.id}>
                <div class="account-main">
                  {a.avatar_url ? <img src={a.avatar_url} alt="" class="account-avatar" /> : <div class="account-avatar" aria-hidden="true" />}
                  <div style="min-width:0">
                    <div class="account-name" style="overflow-wrap:anywhere">{a.account_name || a.platform_account_id}</div>
                    <div class="account-sub">
                      {a.platform} · <span class={`badge ${statusClass[a.status] || 'muted'}`}>{statusLabel[a.status] || a.status}</span>
                      {a.status === 'expired' || a.status === 'error' ? <span class="small muted"> · Hubungkan ulang dari kartu platform</span> : null}
                    </div>
                    {typeof a.daily_publish_limit === 'number' && (
                      <div class="small muted" style="margin-top:4px">Publikasi hari ini: {a.daily_published_today ?? 0}/{a.daily_publish_limit} (reset 00:00 UTC)</div>
                    )}
                  </div>
                </div>
                <button class="btn danger" type="button" onClick={() => { setMsg(''); setRevokeTarget(a); }}>Cabut</button>
              </div>
            ))}
          </div>
        )}
      </div>

      {revokeTarget && (
        <div class="modal-backdrop" role="presentation" onClick={(e) => { if (e.target === e.currentTarget && !revokeBusy) setRevokeTarget(null); }}>
          <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="revoke-title">
            <h2 id="revoke-title">Cabut koneksi akun?</h2>
            <p class="muted" style="margin:8px 0 0">
              Akun <strong>{revokeTarget.account_name || revokeTarget.platform_account_id}</strong> ({revokeTarget.platform}) akan dicabut. Postingan yang masih memakai akun ini bisa terpengaruh.
            </p>
            <div class="modal-actions">
              <button class="btn" type="button" disabled={revokeBusy} onClick={() => setRevokeTarget(null)}>Kembali</button>
              <button class="btn danger" type="button" disabled={revokeBusy} onClick={() => void confirmRevoke()}>
                {revokeBusy ? 'Mencabut...' : 'Ya, cabut koneksi'}
              </button>
            </div>
          </div>
        </div>
      )}
    </Layout>
  );
}
