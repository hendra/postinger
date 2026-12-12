import { useState } from 'preact/hooks';
import useSWR from 'swr';
import { Link } from 'wouter-preact';
import { Layout } from '../components/Layout';
import { Icon } from '../components/Icon';
import { api } from '../lib/api';
import type { MediaAsset } from '../lib/types';

function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function Media() {
  const { data, error, isLoading, mutate } = useSWR(
    '/v1/media',
    (p) => api<{ items: MediaAsset[] }>(p),
    { revalidateOnFocus: false, dedupingInterval: 60_000 }
  );
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'image' | 'video'>('all');
  const items = data?.items ?? [];
  const visibleItems = items.filter((item) => {
    const matchesType = typeFilter === 'all' || item.content_type.startsWith(`${typeFilter}/`);
    return matchesType && item.object_key.split('/').pop()?.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase());
  });

  async function remove(id: string) {
    if (!confirm('Hapus media ini? Media yang belum dipakai saja yang bisa dihapus.')) return;
    setBusy(id); setMsg(''); setErr('');
    try {
      await api(`/v1/media/${id}`, { method: 'DELETE' });
      setMsg('Media dihapus.');
      await mutate();
    } catch (e: any) {
      setErr(e.message || 'Gagal menghapus media.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <Layout>
      <div class="page-header workspace-page-header">
        <div>
          <p class="section-kicker">Pustaka konten</p>
          <h1>Media</h1>
          <p class="muted">Temukan gambar dan video yang pernah diunggah untuk postingan Anda.</p>
        </div>
        <Link href="/composer" class="btn primary">Buat postingan</Link>
      </div>

      {msg && <div class="alert ok" style="margin-bottom:16px">{msg}</div>}
      {err && <div class="alert error" style="margin-bottom:16px">{err}</div>}
      {error && <div class="alert error" style="margin-bottom:16px">{(error as any)?.message || 'Gagal memuat media.'}</div>}

      {!isLoading && items.length > 0 && <p class="media-count">{items.length} media terbaru dimuat. Pencarian berlaku untuk daftar ini.</p>}
      {!isLoading && items.length > 0 && <div class="media-toolbar" role="search">
        <label>Cari media yang dimuat
          <input type="search" value={search} onInput={(event) => setSearch((event.target as HTMLInputElement).value)} placeholder="Cari nama file dalam daftar" />
        </label>
        <label>Jenis media
          <select value={typeFilter} onChange={(event) => setTypeFilter((event.target as HTMLSelectElement).value as 'all' | 'image' | 'video')}>
            <option value="all">Semua</option><option value="image">Gambar</option><option value="video">Video</option>
          </select>
        </label>
      </div>}
      {isLoading ? <div class="card"><p class="muted">Memuat media...</p></div> : items.length === 0 ? (
        <div class="card">
          <div class="empty-panel">
            <span class="empty-panel-icon"><Icon name="media" size={18} /></span>
            <strong>Belum ada media</strong>
            <p>Unggah gambar atau video saat membuat postingan di Composer.</p>
            <Link href="/composer" class="btn primary">Buat postingan</Link>
          </div>
        </div>
      ) : visibleItems.length === 0 ? <div class="card empty">Tidak ada media yang cocok dalam daftar yang dimuat.</div> : (
        <div class="media-grid">
          {visibleItems.map((m) => {
            const isImage = m.content_type.startsWith('image/');
            const isVideo = m.content_type.startsWith('video/');
            const attached = m.status === 'attached';
            return (
              <article key={m.id} class="card media-card">
                <div class="media-preview">
                  {m.previewUrl && isImage ? <img src={m.previewUrl} alt="Pratinjau media" loading="lazy" /> :
                   m.previewUrl && isVideo ? <video src={m.previewUrl} controls preload="metadata" /> :
                   <div class="media-fallback">{isImage ? 'Gambar' : isVideo ? 'Video' : 'Media'}</div>}
                </div>
                <div class="media-meta">
                  <div class="row" style="justify-content:space-between;gap:8px">
                    <span style="font-weight:700">{isImage ? 'Gambar' : isVideo ? 'Video' : 'File'}</span>
                    <span class={`badge ${attached ? 'ok' : m.status === 'pending' ? 'muted' : 'warn'}`}>
                      {attached ? 'Sudah dipakai' : m.status === 'pending' ? 'Belum dipakai' : m.status}
                    </span>
                  </div>
                  <div class="small muted">{fmtBytes(m.size_bytes)} · {new Date(m.created_at).toLocaleString('id-ID')}</div>
                  <div class="small muted" style="word-break:break-all;margin-top:4px">{m.object_key.split('/').pop()}</div>
                </div>
                <div class="row media-card-actions">
                  {!attached && (m.status === 'pending' || m.status === 'deleting') && (
                    <button class="btn danger" type="button" disabled={busy === m.id} onClick={() => void remove(m.id)}>
                      {busy === m.id ? 'Menghapus...' : m.status === 'deleting' ? 'Coba hapus lagi' : 'Hapus'}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </Layout>
  );
}
