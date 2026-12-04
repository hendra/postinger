import { useMemo, useState } from 'preact/hooks';
import useSWR from 'swr';
import { useLocation } from 'wouter-preact';
import { Layout } from '../components/Layout';
import { api } from '../lib/api';
import { datetimeLocalToIso, tzConfig } from '../lib/timezone';
import type { Platform, PresignResponse, Profile, SocialAccount } from '../lib/types';

const PLATFORM_LABEL: Record<Platform, string> = { youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok' };
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const VIDEO_TYPES = new Set(['video/mp4', 'video/quicktime', 'video/webm']);



function uploadWithProgress(url: string, file: File, onProgress: (pct: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', file.type);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
    xhr.onload = () => xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload gagal (${xhr.status})`));
    xhr.onerror = () => reject(new Error('Upload gagal karena masalah jaringan.'));
    xhr.send(file);
  });
}

export function Composer() {
  const [, setLocation] = useLocation();
  const { data } = useSWR('/v1/social-accounts', (p) => api<{ accounts: SocialAccount[] }>(p));
  const { data: meData } = useSWR('/v1/me', (p) => api<{ profile: Profile }>(p));
  const tz = meData?.profile?.timezone;
  const tzLabel = tzConfig(tz).label;
  const accounts = (data?.accounts ?? []).filter((a) => a.status === 'connected');

  const [caption, setCaption] = useState('');
  const [scheduledLocal, setScheduledLocal] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState(0);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);

  const [ytTitle, setYtTitle] = useState('');
  const [ytDesc, setYtDesc] = useState('');
  const [ytPrivacy, setYtPrivacy] = useState<'private' | 'public' | 'unlisted'>('private');
  const [ttPrivacy, setTtPrivacy] = useState('');
  const [ttComment, setTtComment] = useState(false);
  const [ttDuet, setTtDuet] = useState(false);
  const [ttStitch, setTtStitch] = useState(false);

  const selectedAccounts = accounts.filter((a) => selected.includes(a.id));
  const platforms = useMemo(() => [...new Set(selectedAccounts.map((a) => a.platform))], [selectedAccounts]);
  const hasYouTube = platforms.includes('youtube');
  const hasTikTok = platforms.includes('tiktok');

  function toggle(id: string) {
    setSelected((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]);
  }

  function validate(): string | null {
    if (selected.length === 0) return 'Pilih minimal satu akun tujuan.';
    if (!scheduledLocal) return 'Waktu jadwal wajib diisi.';
    const when = new Date(scheduledLocal);
    if (Number.isNaN(when.getTime())) return 'Format waktu jadwal tidak valid.';
    if (file) {
      const isImg = IMAGE_TYPES.has(file.type);
      const isVid = VIDEO_TYPES.has(file.type);
      if (!isImg && !isVid) return 'Format file tidak didukung. Gunakan JPG, PNG, WebP, MP4, MOV, atau WebM.';
      if (isImg && file.size > 10 * 1024 * 1024) return 'Ukuran gambar maksimal 10 MB.';
      if (isVid && file.size > 50 * 1024 * 1024) return 'Ukuran video maksimal 50 MB.';
      if ((hasYouTube || hasTikTok) && !isVid) return 'YouTube dan TikTok membutuhkan satu video.';
      if (platforms.includes('instagram') && !isImg && !isVid) return 'Instagram membutuhkan satu foto atau video.';
    } else {
      if (platforms.some((p) => p === 'youtube' || p === 'tiktok' || p === 'instagram')) return 'Platform yang dipilih membutuhkan media.';
    }
    if (hasYouTube && !ytTitle.trim()) return 'Judul YouTube wajib diisi.';
    if (hasTikTok && !ttPrivacy) return 'Pilih tingkat privasi TikTok.';
    return null;
  }

  async function onSubmit(e: Event) {
    e.preventDefault();
    setErr(''); setMsg('');
    const v = validate();
    if (v) { setErr(v); return; }
    setLoading(true); setProgress(0);
    try {
      let mediaAssetIds: string[] = [];
      if (file) {
        const presign = await api<PresignResponse>('/v1/uploads/presign', {
          method: 'POST',
          body: JSON.stringify({ filename: file.name, contentType: file.type, sizeBytes: file.size }),
        });
        await uploadWithProgress(presign.uploadUrl, file, setProgress);
        mediaAssetIds = [presign.asset.id];
      }

      const platformOptions: Record<string, unknown> = {};
      if (hasYouTube) platformOptions.youtube = { title: ytTitle.trim(), description: ytDesc, privacyStatus: ytPrivacy };
      if (hasTikTok) platformOptions.tiktok = { privacyLevel: ttPrivacy, disableComment: ttComment, disableDuet: ttDuet, disableStitch: ttStitch };

      await api('/v1/posts', {
        method: 'POST',
        body: JSON.stringify({
          caption,
          scheduledAt: datetimeLocalToIso(scheduledLocal, tz),
          targetAccountIds: selected,
          mediaAssetIds,
          platformOptions,
        }),
      });
      setMsg('Postingan berhasil dijadwalkan.');
      setTimeout(() => setLocation('/'), 600);
    } catch (e: any) {
      setErr(e.message || 'Gagal membuat postingan.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <Layout>
      <div class="page-header"><div><h1>Buat Postingan</h1><p class="muted">Jadwalkan satu konten ke beberapa platform.</p></div></div>
      <form class="card stack" onSubmit={onSubmit}>
        {err && <div class="alert error">{err}</div>}
        {msg && <div class="alert ok">{msg}</div>}

        <label>Caption
          <textarea value={caption} onInput={(e) => setCaption((e.target as HTMLTextAreaElement).value)} maxLength={2200} placeholder="Tulis caption..." />
        </label>

        <label>Waktu Jadwal ({tzLabel})
          <input type="datetime-local" value={scheduledLocal} onInput={(e) => setScheduledLocal((e.target as HTMLInputElement).value)} required />
        </label>
        <p class="small muted" style="margin-top:-4px">Waktu diinterpretasikan sebagai {tzLabel}. Ubah di <a href="/settings">Pengaturan</a>.</p>

        <div>
          <div style="font-weight:600;font-size:14px;margin-bottom:8px">Akun Tujuan</div>
          {accounts.length === 0 ? <p class="muted">Belum ada akun terhubung. <a href="/accounts">Hubungkan akun</a>.</p> : (
            <div class="grid-2">
              {accounts.map((a) => (
                <label key={a.id} class="row" style="font-weight:500">
                  <input type="checkbox" checked={selected.includes(a.id)} onChange={() => toggle(a.id)} style="width:auto" />
                  <span>{PLATFORM_LABEL[a.platform]} — {a.account_name || a.platform_account_id}</span>
                </label>
              ))}
            </div>
          )}
        </div>

        <label>Media (opsional, maksimal 1 file)
          <input type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm" onChange={(e) => setFile((e.target as HTMLInputElement).files?.[0] ?? null)} />
        </label>
        {file && <div class="small">File: {file.name} ({Math.ceil(file.size / 1024 / 1024)} MB)</div>}
        {loading && file && <div class="progress"><div style={`width:${progress}%`} /></div>}

        {hasYouTube && (
          <div class="card stack" style="background:#fafafa">
            <h2>Opsi YouTube</h2>
            <label>Judul<input value={ytTitle} onInput={(e) => setYtTitle((e.target as HTMLInputElement).value)} maxLength={100} required /></label>
            <label>Deskripsi<textarea value={ytDesc} onInput={(e) => setYtDesc((e.target as HTMLTextAreaElement).value)} maxLength={5000} /></label>
            <label>Privasi
              <select value={ytPrivacy} onChange={(e) => setYtPrivacy((e.target as HTMLSelectElement).value as any)}>
                <option value="private">Private</option><option value="unlisted">Unlisted</option><option value="public">Public</option>
              </select>
            </label>
          </div>
        )}

        {hasTikTok && (
          <div class="card stack" style="background:#fafafa">
            <h2>Opsi TikTok</h2>
            <label>Privasi
              <select value={ttPrivacy} onChange={(e) => setTtPrivacy((e.target as HTMLSelectElement).value)}>
                <option value="">Pilih privasi...</option>
                <option value="PUBLIC_TO_EVERYONE">Publik</option>
                <option value="MUTUAL_FOLLOW_FRIENDS">Teman</option>
                <option value="FOLLOWER_OF_CREATOR">Pengikut</option>
                <option value="SELF_ONLY">Hanya saya</option>
              </select>
            </label>
            <label class="row" style="font-weight:500"><input type="checkbox" checked={ttComment} onChange={(e) => setTtComment((e.target as HTMLInputElement).checked)} style="width:auto" /> Nonaktifkan komentar</label>
            <label class="row" style="font-weight:500"><input type="checkbox" checked={ttDuet} onChange={(e) => setTtDuet((e.target as HTMLInputElement).checked)} style="width:auto" /> Nonaktifkan duet</label>
            <label class="row" style="font-weight:500"><input type="checkbox" checked={ttStitch} onChange={(e) => setTtStitch((e.target as HTMLInputElement).checked)} style="width:auto" /> Nonaktifkan stitch</label>
          </div>
        )}

        <div class="row">
          <button class="btn primary" type="submit" disabled={loading}>{loading ? 'Menyimpan...' : 'Jadwalkan Postingan'}</button>
        </div>
      </form>
    </Layout>
  );
}
