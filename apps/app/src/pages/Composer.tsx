import { useEffect, useMemo, useState } from 'preact/hooks';
import useSWR from 'swr';
import { useLocation } from 'wouter-preact';
import { Layout } from '../components/Layout';
import { api } from '../lib/api';
import { datetimeLocalToIso, nowDatetimeLocal, tzConfig } from '../lib/timezone';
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
  const [publishNow, setPublishNow] = useState(false);
  const [scheduledLocal, setScheduledLocal] = useState('');
  const [minLocal, setMinLocal] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState(0);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);
  const [hasPendingUploads, setHasPendingUploads] = useState(false);

  const [ytTitle, setYtTitle] = useState('');
  const [ytDesc, setYtDesc] = useState('');
  const [ytPrivacy, setYtPrivacy] = useState<'private' | 'public' | 'unlisted'>('private');
  const [ttPrivacy, setTtPrivacy] = useState('');
  const [ttComment, setTtComment] = useState(false);
  const [ttDuet, setTtDuet] = useState(false);
  const [ttStitch, setTtStitch] = useState(false);

  useEffect(() => {
    setMinLocal(nowDatetimeLocal(tz));
  }, [tz]);

  const selectedAccounts = accounts.filter((a) => selected.includes(a.id));
  const platforms = useMemo(() => [...new Set(selectedAccounts.map((a) => a.platform))], [selectedAccounts]);
  const hasYouTube = platforms.includes('youtube');
  const hasTikTok = platforms.includes('tiktok');

  function toggle(id: string) {
    setSelected((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]);
  }

  function validate(): string | null {
    if (!caption.trim()) return 'Caption wajib diisi.';
    if (selected.length === 0) return 'Pilih minimal satu akun tujuan.';
    if (!publishNow) {
      if (!scheduledLocal) return 'Waktu jadwal wajib diisi.';
      const when = new Date(datetimeLocalToIso(scheduledLocal, tz));
      if (Number.isNaN(when.getTime())) return 'Format waktu jadwal tidak valid.';
      if (when.getTime() < Date.now() - 60_000) return 'Waktu jadwal harus sekarang atau di masa depan.';
    }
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

  async function cleanupUploads() {
    setErr(''); setMsg('');
    try {
      const r = await api<{ deleted: number }>('/v1/uploads/pending', { method: 'DELETE' });
      setHasPendingUploads(false);
      setMsg(r.deleted > 0 ? `${r.deleted} upload tertunda dibersihkan. Silakan coba upload lagi.` : 'Tidak ada upload tertunda.');
    } catch (e: any) {
      setErr(e.message || 'Gagal membersihkan upload tertunda.');
    }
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
        let presign: PresignResponse;
        try {
          presign = await api<PresignResponse>('/v1/uploads/presign', {
            method: 'POST',
            body: JSON.stringify({ filename: file.name, contentType: file.type, sizeBytes: file.size }),
          });
        } catch (e: any) {
          if (String(e?.message || '').includes('Kuota upload tercapai')) setHasPendingUploads(true);
          throw e;
        }
        await uploadWithProgress(presign.uploadUrl, file, setProgress);
        mediaAssetIds = [presign.asset.id];
        setHasPendingUploads(false);
      }

      const platformOptions: Record<string, unknown> = {};
      if (hasYouTube) platformOptions.youtube = { title: ytTitle.trim(), description: ytDesc, privacyStatus: ytPrivacy };
      if (hasTikTok) platformOptions.tiktok = { privacyLevel: ttPrivacy, disableComment: ttComment, disableDuet: ttDuet, disableStitch: ttStitch };

      const scheduledAt = publishNow
        ? new Date().toISOString()
        : datetimeLocalToIso(scheduledLocal, tz);

      await api('/v1/posts', {
        method: 'POST',
        body: JSON.stringify({
          caption: caption.trim(),
          scheduledAt,
          targetAccountIds: selected,
          mediaAssetIds,
          platformOptions,
        }),
      });
      setMsg(publishNow ? 'Postingan dikirim untuk diproses sekarang.' : 'Postingan berhasil dijadwalkan.');
      setTimeout(() => setLocation('/'), 700);
    } catch (e: any) {
      setErr(e.message || 'Gagal membuat postingan.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <Layout>
      <div class="page-header">
        <div>
          <h1>Buat Postingan</h1>
          <p class="muted">Tulis caption, pilih akun tujuan, lalu jadwalkan atau terbitkan sekarang.</p>
        </div>
      </div>

      <form class="card composer-form" onSubmit={onSubmit}>
        {err && <div class="alert error" style="margin:16px 20px 0">{err}</div>}
        {msg && <div class="alert ok" style="margin:16px 20px 0">{msg}</div>}

        <div class="composer-grid">
          <section class="form-section">
            <div class="section-head">
              <div>
                <h2>Konten</h2>
                <p class="muted small">Caption untuk semua platform tujuan.</p>
              </div>
              <span class="small">{caption.trim().length}/2200</span>
            </div>
            <label>Caption <span class="req">*</span>
              <textarea class="caption-input" value={caption} onInput={(e) => setCaption((e.target as HTMLTextAreaElement).value)} maxLength={2200} placeholder="Tulis caption postingan..." required />
            </label>
            <label>Media
              <input type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm" onChange={(e) => setFile((e.target as HTMLInputElement).files?.[0] ?? null)} />
            </label>
            <div class="row" style="justify-content:space-between">
              {file ? <span class="small">Dipilih: <strong>{file.name}</strong> ({Math.ceil(file.size / 1024 / 1024)} MB)</span> : <span class="small muted">Maks. 1 file (gambar/video).</span>}
              {hasPendingUploads && <button type="button" class="link-btn" onClick={cleanupUploads} disabled={loading}>Bersihkan upload tertunda</button>}
            </div>
            {loading && file && <div class="progress"><div style={`width:${progress}%`} /></div>}
          </section>

          <section class="form-section">
            <div class="section-head">
              <div>
                <h2>Jadwal & Tujuan</h2>
                <p class="muted small">Zona waktu {tzLabel}. <a href="/settings">Ubah</a></p>
              </div>
            </div>
            <div class="segmented">
              <button type="button" class={publishNow ? 'seg' : 'seg active'} onClick={() => setPublishNow(false)}>Jadwalkan</button>
              <button type="button" class={publishNow ? 'seg active' : 'seg'} onClick={() => { setPublishNow(true); setScheduledLocal(''); }}>Terbitkan sekarang</button>
            </div>
            {!publishNow ? (
              <label>Waktu ({tzLabel}) <span class="req">*</span>
                <input type="datetime-local" value={scheduledLocal} min={minLocal} onInput={(e) => setScheduledLocal((e.target as HTMLInputElement).value)} required={!publishNow} />
              </label>
            ) : (
              <div class="hint-box">Akan diproses pada siklus berikutnya.</div>
            )}

            <div>
              <div class="label-row"><span>Akun tujuan <span class="req">*</span></span><span class="small muted">{selected.length} dipilih</span></div>
              {accounts.length === 0 ? <p class="muted small">Belum ada akun. <a href="/accounts">Hubungkan akun</a>.</p> : (
                <div class="choice-grid compact">
                  {accounts.map((a) => {
                    const checked = selected.includes(a.id);
                    return (
                      <label key={a.id} class={`choice ${checked ? 'active' : ''}`}>
                        <input type="checkbox" checked={checked} onChange={() => toggle(a.id)} />
                        <span class="choice-main">
                          <span class="choice-title">{PLATFORM_LABEL[a.platform]}</span>
                          <span class="small">{a.account_name || a.platform_account_id}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        </div>

        {(hasYouTube || hasTikTok) && (
          <div class={`composer-grid options-grid ${hasYouTube && hasTikTok ? '' : 'single'}`}>
            {hasYouTube && (
              <section class="form-section">
                <div class="section-head"><div><h2>Opsi YouTube</h2><p class="muted small">Wajib untuk YouTube.</p></div></div>
                <div class="inline-fields">
                  <label>Judul <span class="req">*</span><input value={ytTitle} onInput={(e) => setYtTitle((e.target as HTMLInputElement).value)} maxLength={100} required /></label>
                  <label>Privasi
                    <select value={ytPrivacy} onChange={(e) => setYtPrivacy((e.target as HTMLSelectElement).value as any)}>
                      <option value="private">Private</option><option value="unlisted">Unlisted</option><option value="public">Public</option>
                    </select>
                  </label>
                </div>
                <label>Deskripsi<textarea rows={2} value={ytDesc} onInput={(e) => setYtDesc((e.target as HTMLTextAreaElement).value)} maxLength={5000} /></label>
              </section>
            )}

            {hasTikTok && (
              <section class="form-section">
                <div class="section-head"><div><h2>Opsi TikTok</h2><p class="muted small">Wajib untuk TikTok.</p></div></div>
                <label>Privasi <span class="req">*</span>
                  <select value={ttPrivacy} onChange={(e) => setTtPrivacy((e.target as HTMLSelectElement).value)}>
                    <option value="">Pilih privasi...</option>
                    <option value="PUBLIC_TO_EVERYONE">Publik</option>
                    <option value="MUTUAL_FOLLOW_FRIENDS">Teman</option>
                    <option value="FOLLOWER_OF_CREATOR">Pengikut</option>
                    <option value="SELF_ONLY">Hanya saya</option>
                  </select>
                </label>
                <div class="choice-grid compact">
                  <label class="choice"><input type="checkbox" checked={ttComment} onChange={(e) => setTtComment((e.target as HTMLInputElement).checked)} /><span class="choice-main"><span class="choice-title">Nonaktifkan komentar</span></span></label>
                  <label class="choice"><input type="checkbox" checked={ttDuet} onChange={(e) => setTtDuet((e.target as HTMLInputElement).checked)} /><span class="choice-main"><span class="choice-title">Nonaktifkan duet</span></span></label>
                  <label class="choice"><input type="checkbox" checked={ttStitch} onChange={(e) => setTtStitch((e.target as HTMLInputElement).checked)} /><span class="choice-main"><span class="choice-title">Nonaktifkan stitch</span></span></label>
                </div>
              </section>
            )}
          </div>
        )}

        <div class="form-actions">
          <button class="btn primary" type="submit" disabled={loading}>{loading ? 'Menyimpan...' : (publishNow ? 'Terbitkan Sekarang' : 'Jadwalkan Postingan')}</button>
          <span class="small muted">{publishNow ? 'Akan diproses secepatnya.' : `Zona waktu: ${tzLabel}`}</span>
        </div>
      </form>
    </Layout>
  );
}
