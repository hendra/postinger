import { useEffect, useState } from 'preact/hooks';
import useSWR from 'swr';
import { Link, useSearch } from 'wouter-preact';
import { PLATFORM_AVAILABILITY } from '@jadwaloka/shared';
import { Layout } from '../components/Layout';
import { Icon } from '../components/Icon';
import { SocialIcon } from '../components/SocialIcon';
import { api, getWorkspaceUsage, PLAN_DEFINITIONS } from '../lib/api';
import type { MeResponse, Platform, SocialAccount } from '../lib/types';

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

  const { data: meData } = useSWR('/v1/me', (p) => api<MeResponse>(p));
  const workspaceId = meData?.workspace?.id;
  const { data: usageData, mutate: mutateUsage } = useSWR(
    workspaceId ? `/v1/workspaces/${workspaceId}/usage` : null,
    () => getWorkspaceUsage(workspaceId!)
  );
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
        quota_exceeded: 'Batas akun sosial media untuk paket saat ini sudah tercapai.',
      };
      setMsgKind('error');
      setMsg(map[oauthError] ?? `Gagal menghubungkan akun: ${oauthError}`);
    }
    if (connected || oauthError) {
      window.history.replaceState({}, '', '/accounts');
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
      await Promise.all([mutate(), mutateUsage()]);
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
      await Promise.all([mutate(), mutateUsage()]);
    } catch (e: any) {
      setMsgKind('error');
      setMsg(e.message || 'Gagal mencabut koneksi akun.');
    } finally {
      setRevokeBusy(false);
    }
  }

  const accounts = data?.accounts ?? [];
  const activeAccountCount = usageData?.usage.socialAccounts ?? accounts.filter((a) => a.status !== 'revoked').length;
  const maxSocialAccounts = usageData?.limits.maxSocialAccounts ?? PLAN_DEFINITIONS.free.maxSocialAccounts;
  const maxPerPlatform = usageData?.limits.maxSocialAccountsPerPlatform ?? PLAN_DEFINITIONS.free.maxSocialAccountsPerPlatform;
  const currentPlanName = usageData ? PLAN_DEFINITIONS[usageData.plan].name : PLAN_DEFINITIONS.free.name;
  const atCapacity = activeAccountCount >= maxSocialAccounts;


  return (
    <Layout>
      <div class="page-header workspace-page-header">
        <div>
          <p class="section-kicker">Koneksi</p>
          <h1>Akun sosial</h1>
          <p class="muted">Hubungkan akun yang ingin Anda gunakan untuk menjadwalkan dan menerbitkan postingan.</p>
        </div>
      </div>

      <div aria-live="polite" class="sr-live">{msg}</div>
      {msg && <div class={`alert ${msgKind}`} style="margin-bottom:16px" role={msgKind === 'error' ? 'alert' : 'status'}>{msg}</div>}
      {error && <div class="alert error" style="margin-bottom:16px" role="alert">{(error as any).message || 'Gagal memuat akun sosial.'}</div>}

      {pending.length > 0 && (
        <div class="card workspace-panel" style="margin-bottom:16px">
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
                  <SocialIcon platform={a.platform} size={18} variant="badge" />
                  {a.avatar_url ? <img src={a.avatar_url} alt="" class="account-avatar" /> : null}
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

      <div class="card workspace-panel" style="margin-bottom:16px">
        <div class="section-head">
          <div>
            <h2>Hubungkan platform</h2>
            <p class="muted small">
              Paket {currentPlanName} mendukung hingga {maxSocialAccounts} akun sosial media di workspace ini. Kamu akan diarahkan ke halaman izin resmi platform.
            </p>
          </div>
          <span class={`badge ${atCapacity ? 'warn' : ''}`}>
            {activeAccountCount} / {maxSocialAccounts} akun
          </span>
        </div>
        <div class="progress" style="margin-top:12px" aria-hidden="true">
          <div style={`width:${Math.min(100, Math.round((activeAccountCount / Math.max(1, maxSocialAccounts)) * 100))}%`} />
        </div>
        {atCapacity && (
          <div class="alert error" style="margin-top:12px" role="status">
            Batas {maxSocialAccounts} akun sosial media untuk paket {currentPlanName} sudah tercapai.{' '}
            <Link href="/settings" style="font-weight:700;text-decoration:underline">
              Mulai uji coba 14 hari atau upgrade paket
            </Link>
            . Akun yang kedaluwarsa/bermasalah tetap dapat dihubungkan ulang.
          </div>
        )}
        <div class="accounts-grid">
          {PLATFORMS.map((p) => {
            const platformAccounts = accounts.filter((a) => a.platform === p.id);
            const count = platformAccounts.length;
            const hasReconnectable = platformAccounts.some((a) => a.status === 'expired' || a.status === 'error');
            const platformAtCapacity = count >= maxPerPlatform;
            const unavailable = PLATFORM_AVAILABILITY[p.id]?.available === false;
            const isDisabled = unavailable || (atCapacity && !hasReconnectable) || (platformAtCapacity && !hasReconnectable);
            const disabledReason = unavailable
              ? PLATFORM_AVAILABILITY[p.id]?.reason ?? 'Platform belum tersedia.'
              : platformAtCapacity
                ? `Batas ${maxPerPlatform} akun ${p.label} pada paket ${currentPlanName} sudah tercapai.`
                : 'Batas akun sosial media paket ini sudah tercapai.';
            return (
              <div class={`platform-card ${count > 0 ? 'connected' : ''}`} key={p.id}>
                <div class="platform-card-head">
                  <SocialIcon platform={p.id} size={20} variant="badge" />
                  <div class="platform-meta">
                    <div class="platform-name">{p.label}</div>
                    <div class="small muted">{count} / {maxPerPlatform} akun · {p.hint}</div>
                  </div>
                </div>
                <button
                  class={`btn ${isDisabled ? '' : count > 0 ? '' : 'primary'}`}
                  type="button"
                  onClick={() => connect(p.id)}
                  disabled={isDisabled}
                  title={isDisabled ? disabledReason : undefined}
                >
                  {unavailable
                    ? 'Segera hadir'
                    : hasReconnectable
                      ? 'Hubungkan ulang'
                      : isDisabled
                        ? 'Batas tercapai'
                        : count > 0
                          ? 'Tambah akun'
                          : 'Hubungkan'}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <div class="card workspace-panel">
        <div class="section-head">
          <div>
            <h2>Akun terhubung</h2>
            <p class="muted small">Kelola akun yang aktif untuk penjadwalan posting.</p>
          </div>
        </div>
        {isLoading ? <p class="muted" style="margin-top:12px">Memuat akun...</p> : accounts.length === 0 ? (
          <div class="empty-panel" style="margin-top:14px">
            <span class="empty-panel-icon"><Icon name="accounts" size={18} /></span>
            <strong>Belum ada akun terhubung</strong>
            <p>Hubungkan platform di atas untuk mulai menjadwalkan posting.</p>
          </div>
        ) : (
          <div style="margin-top:14px">
            {accounts.map((a) => (
              <div class="account-row" key={a.id}>
                <div class="account-main">
                  <SocialIcon platform={a.platform} size={18} variant="badge" />
                  {a.avatar_url ? <img src={a.avatar_url} alt="" class="account-avatar" /> : null}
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
                <div class="row" style="gap:8px;flex-shrink:0">
                  {(a.status === 'expired' || a.status === 'error') && (
                    <button class="btn primary" type="button" onClick={() => void connect(a.platform)}>
                      Hubungkan ulang
                    </button>
                  )}
                  <button class="btn danger" type="button" onClick={() => { setMsg(''); setRevokeTarget(a); }}>Cabut</button>
                </div>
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
