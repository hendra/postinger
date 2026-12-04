import useSWR from 'swr';
import { Link } from 'wouter-preact';
import { Layout } from '../components/Layout';
import { api } from '../lib/api';
import { formatDateTime } from '../lib/timezone';
import type { Post, Profile } from '../lib/types';

const STATUS: Record<string, { label: string; cls: string }> = {
  scheduled: { label: 'Terjadwal', cls: 'warn' },
  processing: { label: 'Diproses', cls: 'warn' },
  published: { label: 'Terbit', cls: 'ok' },
  partial_failed: { label: 'Sebagian Gagal', cls: 'err' },
  failed: { label: 'Gagal', cls: 'err' },
  cancelled: { label: 'Dibatalkan', cls: 'muted' },
};

export function Dashboard() {
  const { data, error, isLoading, mutate } = useSWR('/v1/posts?limit=20', (p) => api<{ items: Post[] }>(p));
  const { data: meData } = useSWR('/v1/me', (p) => api<{ profile: Profile }>(p));
  const tz = meData?.profile?.timezone;

  async function cancel(id: string) {
    if (!confirm('Batalkan postingan ini?')) return;
    try { await api(`/v1/posts/${id}`, { method: 'DELETE' }); mutate(); }
    catch (e: any) { alert(e.message); }
  }

  const items = data?.items ?? [];

  return (
    <Layout>
      <div class="page-header">
        <div><h1>Antrian Posting</h1><p class="muted">Lihat dan kelola postingan terjadwal kamu.</p></div>
        <Link href="/composer" class="btn primary">Buat Postingan</Link>
      </div>

      {error && <div class="alert error" style="margin-bottom:16px">{(error as any).message}</div>}
      {isLoading ? <div class="card"><p class="muted">Memuat antrian posting...</p></div> : items.length === 0 ? (
        <div class="card empty">
          <h2>Belum ada postingan</h2>
          <p class="muted">Jadwalkan posting pertamamu ke akun sosial yang sudah terhubung.</p>
          <Link href="/composer" class="btn primary">Buat Postingan</Link>
        </div>
      ) : (
        <div class="list">
          {items.map((p) => {
            const st = STATUS[p.status] || { label: p.status, cls: 'muted' };
            const canCancel = !['published', 'cancelled'].includes(p.status);
            return (
              <div class="item" key={p.id}>
                <div class="row" style="justify-content:space-between;align-items:flex-start">
                  <div style="min-width:0;flex:1">
                    <div class="row" style="margin-bottom:6px">
                      <span class={`badge ${st.cls}`}>{st.label}</span>
                      <span class="small">{formatDateTime(p.scheduled_at, tz)}</span>
                    </div>
                    <div style="font-weight:600;margin-bottom:6px">{p.caption?.slice(0, 120) || '(Tanpa caption)'}</div>
                    <div class="row">
                      {(p.post_targets || []).map((t) => (
                        <span class="badge muted" key={t.id}>{t.platform}: {t.status}{t.last_error ? ' ⚠' : ''}</span>
                      ))}
                    </div>
                  </div>
                  <div class="row">
                    {canCancel && <button class="btn danger" onClick={() => cancel(p.id)}>Batalkan</button>}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Layout>
  );
}
