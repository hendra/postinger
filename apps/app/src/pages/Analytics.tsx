import { useState } from 'preact/hooks';
import useSWR from 'swr';
import { Link } from 'wouter-preact';
import { Layout } from '../components/Layout';
import { Icon } from '../components/Icon';
import { SocialIcon } from '../components/SocialIcon';
import { ApiError, api } from '../lib/api';
import type { AnalyticsOverviewResponse, Platform, SocialAccount } from '../lib/types';

const labels: Record<string, string> = {
  views: 'Tayangan / Views',
  impressions: 'Impresi',
  reach: 'Jangkauan / Reach',
  likes: 'Suka',
  comments: 'Komentar',
  shares: 'Bagikan',
  saves: 'Simpan',
};
const platformLabels: Record<Platform, string> = {
  youtube: 'YouTube',
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  threads: 'Threads',
  pinterest: 'Pinterest',
};

export function Analytics() {
  const [range, setRange] = useState<'7d' | '30d' | '90d'>('30d');
  const [platform, setPlatform] = useState('');
  const [accountId, setAccountId] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const query = `/v1/analytics/overview?range=${range}${platform ? `&platform=${platform}` : ''}${accountId ? `&accountId=${accountId}` : ''}`;
  const { data, error, mutate } = useSWR(query, (path) => api<AnalyticsOverviewResponse>(path));
  const { data: accountsData } = useSWR('/v1/social-accounts', (path) => api<{ accounts: SocialAccount[] }>(path));
  const format = (value: number | null | undefined) => (value === null || value === undefined ? '—' : value.toLocaleString('id-ID'));

  async function refresh() {
    setSyncing(true);
    setNotice(null);
    try {
      await api('/v1/analytics/sync', { method: 'POST' });
      await mutate();
      setNotice({ tone: 'ok', text: 'Data analitik berhasil diperbarui.' });
    } catch (e) {
      setNotice({ tone: 'error', text: e instanceof ApiError ? e.message : 'Sinkronisasi analitik gagal.' });
    } finally {
      setSyncing(false);
    }
  }

  return (
    <Layout>
      <div class="page-header workspace-page-header">
        <div>
          <p class="section-kicker">Wawasan</p>
          <h1>Analitik</h1>
          <p class="muted">Pantau jangkauan dan interaksi postingan yang sudah terbit.</p>
        </div>
        <button class="btn primary" type="button" onClick={refresh} disabled={syncing || data?.totals.publishedPosts === 0}>
          <span class="icon"><Icon name="analytics" size={16} /></span>
          {syncing ? 'Memperbarui…' : 'Perbarui data'}
        </button>
      </div>

      {notice ? <div class={`alert ${notice.tone === 'error' ? 'error' : 'ok'}`} style="margin-bottom:16px" role="status">{notice.text}</div> : null}
      {data?.syncHealth.permissionRequired ? (
        <div class="alert error" style="margin-bottom:16px" role="alert">
          Satu atau lebih akun membutuhkan izin analitik. Hubungkan ulang akun tersebut di <Link href="/accounts">Akun Sosial</Link>.
        </div>
      ) : null}

      <div class="analytics-filters workspace-panel" role="group" aria-label="Filter analitik">
        <div class="segmented" role="group" aria-label="Rentang waktu">
          {(['7d', '30d', '90d'] as const).map((item) => (
            <button key={item} class={`seg${range === item ? ' active' : ''}`} type="button" onClick={() => setRange(item)}>
              {item === '7d' ? '7 Hari' : item === '30d' ? '30 Hari' : '90 Hari'}
            </button>
          ))}
        </div>
        <select aria-label="Filter platform" value={platform} onChange={(event) => setPlatform((event.currentTarget as HTMLSelectElement).value)}>
          <option value="">Semua platform</option>
          {Object.entries(platformLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <select aria-label="Filter akun" value={accountId} onChange={(event) => setAccountId((event.currentTarget as HTMLSelectElement).value)}>
          <option value="">Semua akun</option>
          {(accountsData?.accounts ?? []).map((account) => (
            <option key={account.id} value={account.id}>{account.account_name || account.platform_account_id}</option>
          ))}
        </select>
      </div>

      {error ? (
        <div class="alert error">Gagal memuat analitik. Coba muat ulang halaman.</div>
      ) : data ? (
        <>
          <div class="kpi-grid">
            {(['publishedPosts', 'views', 'impressions', 'reach', 'likes', 'comments', 'shares', 'saves'] as const).map((key) => (
              <div key={key} class="kpi-card">
                <div class="kpi-top">
                  <span class="kpi-label">{key === 'publishedPosts' ? 'Post Terbit' : labels[key]}</span>
                  <span class={`kpi-icon ${key === 'publishedPosts' ? 'ok' : ''}`}>
                    <Icon name={key === 'publishedPosts' ? 'check' : 'analytics'} size={15} />
                  </span>
                </div>
                <strong class="kpi-value">{format(data.totals[key] as number | null | undefined)}</strong>
              </div>
            ))}
          </div>

          {data.totals.publishedTargets === 0 ? (
            <div class="card">
              <div class="empty-panel">
                <span class="empty-panel-icon"><Icon name="analytics" size={18} /></span>
                <strong>Belum ada data terbit</strong>
                <p>Terbitkan postingan lalu perbarui data untuk melihat performanya.</p>
                <Link href="/composer" class="btn primary">Buat postingan</Link>
              </div>
            </div>
          ) : (
            <div class="ops-grid">
              <div class="card workspace-panel">
                <div class="panel-head">
                  <h2>Performa per platform</h2>
                </div>
                <div class="analytics-table">
                  <table>
                    <thead>
                      <tr>
                        <th>Platform</th>
                        <th>Target terbit</th>
                        <th>Views</th>
                        <th>Suka</th>
                        <th>Komentar</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.byPlatform.map((row) => {
                        const plat = String(row.platform) as Platform;
                        return (
                          <tr key={String(row.platform)}>
                            <td>
                              <span class="row" style="gap:8px;flex-wrap:nowrap">
                                <SocialIcon platform={plat} size={16} variant="badge" />
                                <strong>{platformLabels[plat] ?? row.platform}</strong>
                              </span>
                            </td>
                            <td style="font-variant-numeric:tabular-nums">{format(row.publishedTargets as number | null | undefined)}</td>
                            <td style="font-variant-numeric:tabular-nums">{format(row.views as number | null | undefined)}</td>
                            <td style="font-variant-numeric:tabular-nums">{format(row.likes as number | null | undefined)}</td>
                            <td style="font-variant-numeric:tabular-nums">{format(row.comments as number | null | undefined)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <div class="card workspace-panel">
                <div class="panel-head">
                  <h2>Post dengan performa terbaik</h2>
                </div>
                {data.topPosts.length === 0 ? (
                  <div class="empty-panel">
                    <span class="empty-panel-icon"><Icon name="analytics" size={18} /></span>
                    <strong>Belum ada peringkat post</strong>
                    <p>Performa per post akan tampil setelah data metrik selesai disinkronkan.</p>
                  </div>
                ) : data.topPosts.map((row) => (
                  <div class="analytics-top-post" key={row.post_target_id}>
                    <div class="row" style="gap:8px;align-items:flex-start;flex-wrap:nowrap">
                      <SocialIcon platform={row.platform} size={16} variant="badge" />
                      <div style="min-width:0">
                        <strong style="display:block;font-size:14px;overflow-wrap:anywhere">{row.posts?.caption || 'Post tanpa caption'}</strong>
                        <div class="small muted" style="margin-top:3px">
                          {platformLabels[row.platform] ?? row.platform} · {row.views !== null && row.views !== undefined ? `${format(row.views)} views` : `${format(row.impressions)} impresi`} · {format(row.likes)} suka
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      ) : (
        <div class="card"><p class="muted">Memuat analitik…</p></div>
      )}
    </Layout>
  );
}
