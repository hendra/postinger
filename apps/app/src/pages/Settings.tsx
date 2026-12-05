import { useEffect, useState } from 'preact/hooks';
import useSWR from 'swr';
import { CAPTION_MAX_LENGTH, DEFAULT_TIMEZONE, TIMEZONES, TIMEZONE_IDS, type TimezoneId } from '@postinger/shared';
import { Layout } from '../components/Layout';
import { api } from '../lib/api';
import type { CaptionTemplate, Profile } from '../lib/types';

type TemplateDraft = { title: string; caption: string; hashtags: string };
const emptyDraft: TemplateDraft = { title: '', caption: '', hashtags: '' };

export function Settings() {
  const { data, error, isLoading, mutate } = useSWR('/v1/me', (p) => api<{ profile: Profile }>(p));
  const profile = data?.profile;
  const { data: tplData, error: tplError, isLoading: tplLoading, mutate: mutateTpl } = useSWR('/v1/templates', (p) => api<{ items: CaptionTemplate[] }>(p));
  const templates = tplData?.items ?? [];

  const [fullName, setFullName] = useState('');
  const [timezone, setTimezone] = useState<TimezoneId>(DEFAULT_TIMEZONE);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  const [tplMsg, setTplMsg] = useState('');
  const [tplErr, setTplErr] = useState('');
  const [draft, setDraft] = useState<TemplateDraft>(emptyDraft);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [tplSaving, setTplSaving] = useState(false);

  useEffect(() => {
    if (!profile) return;
    setFullName(profile.full_name ?? '');
    setTimezone((profile.timezone in TIMEZONES ? profile.timezone : DEFAULT_TIMEZONE) as TimezoneId);
  }, [profile?.id, profile?.full_name, profile?.timezone]);

  async function onSubmit(e: Event) {
    e.preventDefault();
    setMsg(''); setErr(''); setSaving(true);
    try {
      const res = await api<{ profile: Profile }>('/v1/me', {
        method: 'PATCH',
        body: JSON.stringify({ full_name: fullName.trim(), timezone }),
      });
      await mutate(res, { revalidate: false });
      setMsg('Pengaturan berhasil disimpan.');
    } catch (e: any) {
      setErr(e.message || 'Gagal menyimpan pengaturan.');
    } finally {
      setSaving(false);
    }
  }

  function startEdit(t: CaptionTemplate) {
    setEditingId(t.id);
    setDraft({ title: t.title, caption: t.caption, hashtags: t.hashtags ?? '' });
    setTplErr(''); setTplMsg('');
  }

  function cancelEdit() {
    setEditingId(null);
    setDraft(emptyDraft);
  }

  async function saveTemplate(e: Event) {
    e.preventDefault();
    setTplErr(''); setTplMsg('');
    const title = draft.title.trim();
    const caption = draft.caption.trim();
    const hashtags = draft.hashtags.trim();
    if (!title) { setTplErr('Judul template wajib diisi.'); return; }
    if (!caption) { setTplErr('Caption template wajib diisi.'); return; }
    if (caption.length > CAPTION_MAX_LENGTH) { setTplErr(`Caption maksimal ${CAPTION_MAX_LENGTH} karakter.`); return; }
    setTplSaving(true);
    try {
      if (editingId) {
        await api(`/v1/templates/${editingId}`, { method: 'PATCH', body: JSON.stringify({ title, caption, hashtags: hashtags || null }) });
        setTplMsg('Template diperbarui.');
      } else {
        await api('/v1/templates', { method: 'POST', body: JSON.stringify({ title, caption, hashtags: hashtags || null }) });
        setTplMsg('Template disimpan.');
      }
      cancelEdit();
      await mutateTpl();
    } catch (e: any) {
      setTplErr(e.message || 'Gagal menyimpan template.');
    } finally {
      setTplSaving(false);
    }
  }

  async function deleteTemplate(id: string) {
    if (!confirm('Hapus template ini?')) return;
    setTplErr(''); setTplMsg('');
    try {
      await api(`/v1/templates/${id}`, { method: 'DELETE' });
      if (editingId === id) cancelEdit();
      setTplMsg('Template dihapus.');
      await mutateTpl();
    } catch (e: any) {
      setTplErr(e.message || 'Gagal menghapus template.');
    }
  }

  return (
    <Layout>
      <div class="page-header">
        <div>
          <h1>Pengaturan</h1>
          <p class="muted">Kelola profil, zona waktu, dan template caption.</p>
        </div>
      </div>

      {error && <div class="alert error" style="margin-bottom:16px">{(error as any).message}</div>}

      <div class="settings-grid">
        <form class="card stack" onSubmit={onSubmit}>
          <div>
            <h2>Profil</h2>
            <p class="muted small">Nama ini dipakai untuk personalisasi akunmu.</p>
          </div>

          {err && <div class="alert error">{err}</div>}
          {msg && <div class="alert ok">{msg}</div>}

          <label>Email
            <input type="email" value={profile?.email ?? ''} disabled />
          </label>

          <label>Nama lengkap
            <input
              type="text"
              value={fullName}
              onInput={(e) => setFullName((e.target as HTMLInputElement).value)}
              maxLength={120}
              placeholder="Nama kamu"
              disabled={isLoading || saving}
            />
          </label>

          <label>Zona waktu
            <select
              value={timezone}
              onChange={(e) => setTimezone((e.target as HTMLSelectElement).value as TimezoneId)}
              disabled={isLoading || saving}
            >
              {TIMEZONE_IDS.map((id) => (
                <option key={id} value={id}>{TIMEZONES[id].name}</option>
              ))}
            </select>
          </label>
          <p class="small muted" style="margin-top:-4px">
            Zona waktu dipakai saat kamu menjadwalkan posting. Default: WIB (Asia/Jakarta).
          </p>

          <div class="row">
            <button class="btn primary" type="submit" disabled={isLoading || saving}>
              {saving ? 'Menyimpan...' : 'Simpan perubahan'}
            </button>
          </div>
        </form>

        <div class="card stack">
          <div>
            <h2>Info zona waktu</h2>
            <p class="muted small">Semua jadwal disimpan secara aman dan ditampilkan sesuai zona waktu pilihanmu.</p>
          </div>
          <div class="tz-list">
            {TIMEZONE_IDS.map((id) => (
              <div class={`tz-item ${timezone === id ? 'active' : ''}`} key={id}>
                <span class="tz-badge">{TIMEZONES[id].label}</span>
                <span class="muted">{TIMEZONES[id].name}</span>
              </div>
            ))}
          </div>
        </div>

        <form class="card stack settings-templates" onSubmit={saveTemplate} style="grid-column: 1 / -1;">
          <div>
            <h2>Template Caption</h2>
            <p class="muted small">Simpan caption/hashtag yang sering dipakai. Template hanya milik akunmu.</p>
          </div>

          {tplErr && <div class="alert error">{tplErr}</div>}
          {tplMsg && <div class="alert ok">{tplMsg}</div>}

          <div class="settings-templates-grid">
            <div class="stack" style="gap:10px">
              <label>Judul template
                <input type="text" value={draft.title} maxLength={120} placeholder="Contoh: Promo minggu ini" onInput={(e) => setDraft({ ...draft, title: (e.target as HTMLInputElement).value })} />
              </label>
              <label>Caption
                <textarea value={draft.caption} maxLength={CAPTION_MAX_LENGTH} rows={3} placeholder="Tulis caption template..." onInput={(e) => setDraft({ ...draft, caption: (e.target as HTMLTextAreaElement).value })} />
              </label>
              <p class="small muted" style="margin-top:-4px">{draft.caption.length}/{CAPTION_MAX_LENGTH}</p>
              <label>Hashtag (opsional)
                <input type="text" value={draft.hashtags} maxLength={500} placeholder="#postinger #umkm" onInput={(e) => setDraft({ ...draft, hashtags: (e.target as HTMLInputElement).value })} />
              </label>
              <div class="row">
                <button class="btn primary" type="submit" disabled={tplSaving}>{tplSaving ? 'Menyimpan...' : editingId ? 'Simpan perubahan' : 'Tambah template'}</button>
                {editingId && <button class="btn" type="button" onClick={cancelEdit}>Batal edit</button>}
              </div>
            </div>

            <div class="settings-template-list">
              <h3 style="margin:0 0 8px;font-size:15px">Template tersimpan</h3>
              {tplLoading ? <p class="muted small">Memuat template...</p> : tplError ? <p class="small" style="color:#b91c1c">Gagal memuat template.</p> : templates.length === 0 ? <p class="muted small">Belum ada template.</p> : (
                <div class="stack" style="gap:10px;max-height:280px;overflow:auto;padding-right:4px">
                  {templates.map((t) => (
                    <div key={t.id} class="tz-item" style="align-items:flex-start;justify-content:space-between;gap:12px">
                      <div style="min-width:0">
                        <div style="font-weight:700">{t.title}</div>
                        <div class="small muted" style="white-space:pre-wrap;margin-top:4px">{t.caption.length > 120 ? t.caption.slice(0, 120) + '…' : t.caption}</div>
                        {t.hashtags && <div class="small muted" style="margin-top:4px">{t.hashtags}</div>}
                      </div>
                      <div class="row" style="flex-shrink:0">
                        <button class="btn" type="button" onClick={() => startEdit(t)}>Edit</button>
                        <button class="btn danger" type="button" onClick={() => void deleteTemplate(t.id)}>Hapus</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </form>
      </div>
    </Layout>
  );
}
