import { useState } from 'preact/hooks';
import useSWR from 'swr';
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
  const { data, error, isLoading, mutate } = useSWR('/v1/media', (p) => api<{ items: MediaAsset[] }>(p));
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const items = data?.items ?? [];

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
      <div class="page-header">
        <div>
          <h1><span class="heading-icon"><Icon name="media" size={24} /></span>Media</h1>
          <p class="muted">Lihat media yang pernah kamu unggah. Media yang belum dipakai bisa dihapus atau dipilih saat membuat posting.</p>
        </div>
      </div>

      {msg && <div class="alert ok" style="margin-bottom:16px">{msg}</div>}
      {err && <div class="alert error" style="margin-bottom:16px">{err}</div>}
      {error && <div class="alert error" style="margin-bottom:16px">{(error as any)?.message || 'Gagal memuat media.'}</div>}

      {isLoading ? <div class="card"><p class="muted">Memuat media...</p></div> : items.length === 0 ? (
        <div class="card"><p class="muted">Belum ada media.</p></div>
      ) : (
        <div class="media-grid">
          {items.map((m) => {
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
                  <div style="font-weight:700">{isImage ? 'Gambar' : isVideo ? 'Video' : 'File'} <span class="small muted">({m.content_type || 'unknown'})</span></div>
                  <div class="small muted">{fmtBytes(m.size_bytes)} · {new Date(m.created_at).toLocaleString('id-ID')}</div>
                  <div class="small" style="margin-top:4px">
                    Status: <strong>{attached ? 'Sudah dipakai' : m.status === 'pending' ? 'Belum dipakai' : m.status}</strong>
                  </div>
                  <div class="small muted" style="word-break:break-all;margin-top:4px">{m.object_key.split('/').pop()}</div>
                </div>
                <div class="row" style="margin-top:10px">
                  {!attached && m.status === 'pending' && (
                    <button class="btn danger" type="button" disabled={busy === m.id} onClick={() => void remove(m.id)}>
                      {busy === m.id ? 'Menghapus...' : 'Hapus'}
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
