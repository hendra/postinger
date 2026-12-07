import { useState } from 'preact/hooks';
import useSWR from 'swr';
import { Layout } from '../components/Layout';
import { Icon } from '../components/Icon';
import { ApiError, api } from '../lib/api';
import type { AnalyticsOverviewResponse, Platform, SocialAccount } from '../lib/types';

const labels: Record<string, string> = { views: 'Tayangan / Views', impressions: 'Impresi', reach: 'Jangkauan / Reach', likes: 'Suka', comments: 'Komentar', shares: 'Bagikan', saves: 'Simpan' };
const platformLabels: Record<Platform, string> = { youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok', threads: 'Threads', pinterest: 'Pinterest' };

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
    setSyncing(true); setNotice(null);
    try { await api('/v1/analytics/sync', { method: 'POST' }); await mutate(); setNotice({ tone: 'ok', text: 'Data analitik berhasil diperbarui.' }); }
    catch (e) { setNotice({ tone: 'error', text: e instanceof ApiError ? e.message : 'Sinkronisasi analitik gagal.' }); }
    finally { setSyncing(false); }
  }
  return <Layout>
    <div class="page-header"><div><h1>Analitik</h1><p class="muted">Ringkasan performa postingan yang sudah terbit.</p></div><button class="btn primary" type="button" onClick={refresh} disabled={syncing}><span class="icon"><Icon name="analytics" size={16} /></span>{syncing ? 'Memperbarui…' : 'Perbarui data'}</button></div>
    {notice ? <div class={`alert ${notice.tone}`} role="status">{notice.text}</div> : null}
    {data?.syncHealth.permissionRequired ? <div class="alert error" role="alert">Satu atau lebih akun membutuhkan izin analitik. Hubungkan ulang akun tersebut di <a href="/accounts">Akun Sosial</a>.</div> : null}
    <div class="analytics-filters"><div class="segmented">{(['7d', '30d', '90d'] as const).map((item) => <button key={item} class={range === item ? 'active' : ''} type="button" onClick={() => setRange(item)}>{item === '7d' ? '7 Hari' : item === '30d' ? '30 Hari' : '90 Hari'}</button>)}</div><select value={platform} onChange={(event) => setPlatform((event.currentTarget as HTMLSelectElement).value)}><option value="">Semua platform</option>{Object.entries(platformLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><select value={accountId} onChange={(event) => setAccountId((event.currentTarget as HTMLSelectElement).value)}><option value="">Semua akun</option>{(accountsData?.accounts ?? []).map((account) => <option key={account.id} value={account.id}>{account.account_name || account.platform_account_id}</option>)}</select></div>
    {error ? <div class="alert error">Gagal memuat analitik. Coba muat ulang halaman.</div> : data ? <>
      <div class="analytics-kpis">{['publishedPosts', 'views', 'impressions', 'reach', 'likes', 'comments', 'shares', 'saves'].map((key) => <div key={key} class="card analytics-kpi"><span class="muted">{key === 'publishedPosts' ? 'Post Terbit' : labels[key]}</span><strong>{format(data.totals[key as keyof typeof data.totals] as number | null | undefined)}</strong></div>)}</div>
      {data.totals.publishedTargets === 0 ? <div class="empty"><h2>Belum ada data terbit</h2><p class="muted">Terbitkan postingan lalu perbarui data untuk melihat performanya.</p></div> : <><div class="card"><h2>Performa per platform</h2><div class="analytics-table"><table><thead><tr><th>Platform</th><th>Target terbit</th><th>Views</th><th>Suka</th><th>Komentar</th></tr></thead><tbody>{data.byPlatform.map((row) => <tr key={String(row.platform)}><td>{platformLabels[row.platform as Platform] ?? row.platform}</td><td>{format(row.publishedTargets as number | null | undefined)}</td><td>{format(row.views as number | null | undefined)}</td><td>{format(row.likes as number | null | undefined)}</td><td>{format(row.comments as number | null | undefined)}</td></tr>)}</tbody></table></div></div><div class="card"><h2>Post dengan performa terbaik</h2>{data.topPosts.map((row) => <div class="analytics-top-post" key={row.post_target_id}><strong>{row.posts?.caption || 'Post tanpa caption'}</strong><div class="small muted">{platformLabels[row.platform]} · {row.views !== null && row.views !== undefined ? `${format(row.views)} views` : `${format(row.impressions)} impresi`} · {format(row.likes)} suka</div></div>)}</div></>}
    </> : <div class="card">Memuat analitik…</div>}
  </Layout>;
}
