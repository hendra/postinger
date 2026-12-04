import { useEffect, useState } from 'preact/hooks';
import useSWR from 'swr';
import { DEFAULT_TIMEZONE, TIMEZONES, TIMEZONE_IDS, type TimezoneId } from '@postinger/shared';
import { Layout } from '../components/Layout';
import { api } from '../lib/api';
import type { Profile } from '../lib/types';

export function Settings() {
  const { data, error, isLoading, mutate } = useSWR('/v1/me', (p) => api<{ profile: Profile }>(p));
  const profile = data?.profile;

  const [fullName, setFullName] = useState('');
  const [timezone, setTimezone] = useState<TimezoneId>(DEFAULT_TIMEZONE);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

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

  return (
    <Layout>
      <div class="page-header">
        <div>
          <h1>Pengaturan</h1>
          <p class="muted">Kelola profil dan zona waktu jadwal posting kamu.</p>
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
      </div>
    </Layout>
  );
}
