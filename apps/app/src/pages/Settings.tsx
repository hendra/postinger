import { useEffect, useState } from 'preact/hooks';
import useSWR, { useSWRConfig } from 'swr';
import { CAPTION_MAX_LENGTH, DEFAULT_TIMEZONE, TEMPLATE_HASHTAGS_MAX_LENGTH, TEMPLATE_TITLE_MAX_LENGTH, TIMEZONES, TIMEZONE_IDS, type TimezoneId } from '@postinger/shared';
import { Layout } from '../components/Layout';
import { supabase } from '../lib/supabase';
import { PasswordInput } from '../components/PasswordInput';
import { api, ApiError, cancelBillingPayment, cancelBillingRenewal, changeBillingPaymentMethod, createBillingCheckout, formatPlanPriceIdr, formatRemainingDays, getBillingPayments, getBillingSummary, getPlanStatusLabel, getWorkspaceUsage, PLAN_DEFINITIONS, reconcileBillingPayment, startWorkspaceTrial, UPGRADE_CTA_URL, type BillingPayment, type BillingSummary } from '../lib/api';
import type { CaptionTemplate, MeResponse, Profile } from '../lib/types';

type TemplateDraft = { title: string; caption: string; hashtags: string };
type AiTemplateDraft = { title: string; caption: string; hashtags: string[] };
const emptyDraft: TemplateDraft = { title: '', caption: '', hashtags: '' };

export function Settings() {
  const sectionIds = ['profil', 'password', 'template-caption', 'paket-penggunaan', 'paket-tagihan', 'workspace-tim', 'integrasi-agen', 'aplikasi-terhubung'] as const;
  const sectionFromHash = () => {
    const hash = window.location.hash.slice(1);
    return sectionIds.find((id) => id === hash) ?? 'profil';
  };
  const [section, setSection] = useState<string>(sectionFromHash);
  useEffect(() => {
    const update = () => setSection(sectionFromHash());
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  const { data, error, isLoading, mutate } = useSWR('/v1/me', (p) => api<{ profile: Profile }>(p));
  const profile = data?.profile;
  const savedTimezone = (profile?.timezone && profile.timezone in TIMEZONES ? profile.timezone : DEFAULT_TIMEZONE) as TimezoneId;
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

  const [aiTopic, setAiTopic] = useState('');
  const [aiTone, setAiTone] = useState<'santai' | 'profesional' | 'promosi' | 'informatif'>('santai');
  const [aiSize, setAiSize] = useState<'short' | 'medium' | 'long'>('medium');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiResult, setAiResult] = useState<AiTemplateDraft | null>(null);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwMsg, setPwMsg] = useState('');
  const [pwErr, setPwErr] = useState('');
  const [pwSaving, setPwSaving] = useState(false);

  async function onChangePassword(e: Event) {
    e.preventDefault();
    setPwMsg(''); setPwErr('');
    if (newPassword.length < 8) { setPwErr('Password minimal 8 karakter.'); return; }
    if (newPassword !== confirmPassword) { setPwErr('Konfirmasi password tidak cocok.'); return; }
    setPwSaving(true);
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password: newPassword });
      if (updateError) throw updateError;
      setNewPassword('');
      setConfirmPassword('');
      setPwMsg('Password berhasil diperbarui.');
    } catch (e: any) {
      setPwErr(e?.message || 'Gagal memperbarui password.');
    } finally {
      setPwSaving(false);
    }
  }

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

  const hasDraftContent = Boolean(draft.title.trim() || draft.caption.trim() || draft.hashtags.trim());

  async function generateTemplateAi() {
    setAiError('');
    const topic = aiTopic.trim();
    if (topic.length < 3) {
      setAiError('Isi ide template minimal 3 karakter.');
      return;
    }
    setAiLoading(true);
    try {
      const res = await api<AiTemplateDraft>('/v1/ai/template', {
        method: 'POST',
        body: JSON.stringify({ topic, language: 'id', tone: aiTone, outputSize: aiSize }),
      });
      setAiResult({ title: res.title, caption: res.caption, hashtags: res.hashtags });
    } catch (e: any) {
      setAiError(e?.message || 'Gagal menghasilkan template AI.');
    } finally {
      setAiLoading(false);
    }
  }

  function applyAiTemplate() {
    if (!aiResult) return;
    setDraft({
      title: aiResult.title.slice(0, TEMPLATE_TITLE_MAX_LENGTH),
      caption: aiResult.caption.slice(0, CAPTION_MAX_LENGTH),
      hashtags: aiResult.hashtags.join(' ').slice(0, TEMPLATE_HASHTAGS_MAX_LENGTH),
    });
    setAiResult(null);
    setAiError('');
    setTplErr('');
    setTplMsg('Draf AI diterapkan ke form. Tinjau lalu simpan template.');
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
      <div class="page-header settings-page-header">
        <div>
          <p class="section-kicker">Akun dan workspace</p>
          <h1>Pengaturan</h1>
          <p class="muted">Kelola profil, cara kerja tim, paket, dan koneksi aplikasi dari satu tempat.</p>
        </div>
      </div>

      {error && <div class="alert error" style="margin-bottom:16px">{(error as any).message}</div>}

      <nav class="settings-jump-nav" aria-label="Bagian pengaturan">
        {sectionIds.map((id, index) => <a key={id} href={`#${id}`} aria-current={section === id ? 'page' : undefined} onClick={() => setSection(id)}>{['Profil', 'Password', 'Template', 'Paket dan penggunaan', 'Tagihan', 'Workspace dan tim', 'Token agen', 'Aplikasi terhubung'][index]}</a>)}
      </nav>

      <div class="settings-grid settings-page-grid">
        <form id="profil" hidden={section !== 'profil'} class="card stack settings-profile-card" onSubmit={onSubmit}>
          <div>
            <h2>Profil</h2>
            <p class="muted small">Atur nama yang tampil dan zona waktu untuk penjadwalan.</p>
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
          <p class="small muted" style="margin-top:-4px">Jadwal postingan mengikuti zona waktu ini. Default: WIB (Asia/Jakarta).</p>

          <div class="row">
            <button class="btn primary" type="submit" disabled={isLoading || saving}>
              {saving ? 'Menyimpan...' : 'Simpan perubahan'}
            </button>
          </div>
        </form>

        <aside hidden={section !== 'profil'} class="card stack settings-timezone-card">
          <div>
            <h2>Zona waktu aktif</h2>
            <p class="muted small">Periksa zona waktu sebelum menjadwalkan postingan untuk tim Anda.</p>
          </div>
          <div class="settings-timezone-current">
            <span class="tz-badge">{TIMEZONES[savedTimezone].label}</span>
            <strong>{TIMEZONES[savedTimezone].name}</strong>
          </div>
          <p class="small muted">Perubahan zona waktu berlaku setelah Anda menyimpan profil.</p>
        </aside>

        <form id="password" hidden={section !== 'password'} class="card stack settings-password-card" onSubmit={onChangePassword}>
          <div>
            <h2>Password</h2>
            <p class="muted small">Ubah password akun Anda. Gunakan minimal 8 karakter.</p>
          </div>

          {pwErr && <div class="alert error" role="alert">{pwErr}</div>}
          {pwMsg && <div class="alert ok" role="status">{pwMsg}</div>}

          <label>Password baru
            <PasswordInput
              name="new-password"
              autocomplete="new-password"
              minLength={8}
              value={newPassword}
              onInput={setNewPassword}
              placeholder="Minimal 8 karakter"
              disabled={pwSaving}
              required
            />
          </label>

          <label>Konfirmasi password baru
            <PasswordInput
              name="confirm-new-password"
              autocomplete="new-password"
              minLength={8}
              value={confirmPassword}
              onInput={setConfirmPassword}
              placeholder="Ulangi password baru"
              disabled={pwSaving}
              required
            />
          </label>

          <div class="row">
            <button class="btn primary" type="submit" disabled={pwSaving || !newPassword || !confirmPassword}>
              {pwSaving ? 'Menyimpan...' : 'Perbarui password'}
            </button>
          </div>
        </form>

        <form id="template-caption" hidden={section !== 'template-caption'} class="card stack settings-templates" onSubmit={saveTemplate} style="grid-column: 1 / -1;">
          <div>
            <h2>Template caption</h2>
            <p class="muted small">Simpan tulisan yang sering dipakai agar posting berikutnya lebih cepat dibuat.</p>
          </div>

          {tplErr && <div class="alert error">{tplErr}</div>}
          {tplMsg && <div class="alert ok">{tplMsg}</div>}

          <div class="settings-templates-grid">
            <div class="stack" style="gap:10px">
              <details class="composer-disclosure composer-ai-card settings-ai-studio">
                <summary class="composer-disclosure-summary">
                  <span>
                    <span class="composer-disclosure-title">Buat template dengan AI</span>
                    <span class="small muted composer-disclosure-sub">Isi ide singkat untuk menghasilkan judul, caption, dan hashtag sekaligus.</span>
                  </span>
                  <span class="composer-disclosure-meta">Opsional</span>
                </summary>
                <div class="composer-disclosure-body">
                  <input
                    type="text"
                    aria-label="Ide template AI"
                    value={aiTopic}
                    maxLength={500}
                    placeholder="Ide template (contoh: promo kopi pagi akhir pekan)"
                    onInput={(e) => setAiTopic((e.target as HTMLInputElement).value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void generateTemplateAi();
                      }
                    }}
                  />
                  <div class="settings-ai-controls">
                    <select aria-label="Nada template AI" value={aiTone} onChange={(e) => setAiTone((e.target as HTMLSelectElement).value as any)}>
                      <option value="santai">Santai</option>
                      <option value="profesional">Profesional</option>
                      <option value="promosi">Promosi</option>
                      <option value="informatif">Informatif</option>
                    </select>
                    <select aria-label="Panjang caption AI" value={aiSize} onChange={(e) => setAiSize((e.target as HTMLSelectElement).value as any)}>
                      <option value="short">Singkat</option>
                      <option value="medium">Sedang</option>
                      <option value="long">Panjang</option>
                    </select>
                    <button type="button" class="btn primary" disabled={aiLoading} onClick={() => void generateTemplateAi()}>
                      {aiLoading ? 'Membuat...' : 'Generate template'}
                    </button>
                  </div>
                  {aiError && <div class="field-error" role="alert">{aiError}</div>}
                  {aiResult && (
                    <div class="composer-ai-result">
                      <div class="small muted">Pratinjau template (belum diterapkan):</div>
                      <div class="settings-ai-preview">
                        <div class="settings-ai-preview-row">
                          <span class="settings-ai-preview-label">Judul</span>
                          <span class="settings-ai-preview-value" style="font-weight:600">{aiResult.title}</span>
                        </div>
                        <div class="settings-ai-preview-row">
                          <span class="settings-ai-preview-label">Caption</span>
                          <span class="settings-ai-preview-value">{aiResult.caption}</span>
                        </div>
                        {aiResult.hashtags.length > 0 && (
                          <div class="settings-ai-preview-row">
                            <span class="settings-ai-preview-label">Hashtag</span>
                            <span class="settings-ai-preview-value muted">{aiResult.hashtags.join(' ')}</span>
                          </div>
                        )}
                      </div>
                      <div class="row" style="gap:8px;flex-wrap:wrap">
                        <button type="button" class="btn primary" onClick={applyAiTemplate}>
                          {hasDraftContent ? 'Ganti isi form' : 'Pakai ke form'}
                        </button>
                        <button type="button" class="btn" onClick={() => setAiResult(null)}>Tutup</button>
                      </div>
                    </div>
                  )}
                </div>
              </details>

              <label>Judul template
                <input type="text" value={draft.title} maxLength={TEMPLATE_TITLE_MAX_LENGTH} placeholder="Contoh: Promo minggu ini" onInput={(e) => setDraft({ ...draft, title: (e.target as HTMLInputElement).value })} />
              </label>
              <label>Caption
                <textarea value={draft.caption} maxLength={CAPTION_MAX_LENGTH} rows={3} placeholder="Tulis caption template..." onInput={(e) => setDraft({ ...draft, caption: (e.target as HTMLTextAreaElement).value })} />
              </label>
              <p class="small muted" style="margin-top:-4px">{draft.caption.length}/{CAPTION_MAX_LENGTH}</p>
              <label>Hashtag (opsional)
                <input type="text" value={draft.hashtags} maxLength={TEMPLATE_HASHTAGS_MAX_LENGTH} placeholder="#postinger #umkm" onInput={(e) => setDraft({ ...draft, hashtags: (e.target as HTMLInputElement).value })} />
              </label>
              <div class="row">
                <button class="btn primary" type="submit" disabled={tplSaving}>{tplSaving ? 'Menyimpan...' : editingId ? 'Simpan perubahan' : 'Tambah template'}</button>
                {editingId && <button class="btn" type="button" onClick={cancelEdit}>Batal edit</button>}
              </div>
            </div>

            <div class="settings-template-list">
              <div class="settings-template-list-head">
                <h3>Template tersimpan</h3>
                <span class="small muted">{templates.length} template</span>
              </div>
              {tplLoading ? <p class="muted small">Memuat template...</p> : tplError ? <p class="small" style="color:#b91c1c">Gagal memuat template.</p> : templates.length === 0 ? <p class="muted small">Belum ada template.</p> : (
                <div class="settings-template-items">
                  {templates.map((t) => (
                    <div key={t.id} class="settings-template-item">
                      <div class="settings-template-copy">
                        <strong>{t.title}</strong>
                        <p class="small muted">{t.caption.length > 120 ? t.caption.slice(0, 120) + '…' : t.caption}</p>
                        {t.hashtags && <p class="small muted">{t.hashtags}</p>}
                      </div>
                      <div class="settings-template-actions">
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

        {section === 'paket-penggunaan' && <PlanUsageSection />}
        {section === 'paket-tagihan' && <BillingSection />}
        {section === 'workspace-tim' && <WorkspaceSection />}
        {section === 'integrasi-agen' && <AgentTokensSection />}
        {section === 'aplikasi-terhubung' && <OAuthGrantsSection />}
      </div>
    </Layout>
  );
}

function PlanUsageSection() {
  const { mutate: mutateCache } = useSWRConfig();
  const { data: meData } = useSWR('/v1/me', (p) => api<MeResponse>(p));
  const workspaceId = meData?.workspace?.id;
  const workspaceName = meData?.workspace?.name;
  const workspaceRole = meData?.workspace?.role;
  const isOwner = workspaceRole === 'owner';

  const usageKey = workspaceId ? `/v1/workspaces/${workspaceId}/usage` : null;
  const { data: usageData, error, isLoading, mutate } = useSWR(
    usageKey,
    () => getWorkspaceUsage(workspaceId!)
  );

  const [trialBusy, setTrialBusy] = useState<'plus' | 'pro' | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  async function activateTrial(plan: 'plus' | 'pro') {
    if (!workspaceId) return;
    setMsg('');
    setErr('');
    setTrialBusy(plan);
    try {
      await startWorkspaceTrial(workspaceId, plan);
      await mutate();
      await mutateCache((key) => typeof key === 'string' && key.startsWith('/v1/'));
      setMsg(`Uji coba 14 hari paket ${PLAN_DEFINITIONS[plan].name} berhasil diaktifkan.`);
    } catch (e: any) {
      setErr(e?.message || 'Gagal mengaktifkan uji coba.');
    } finally {
      setTrialBusy(null);
    }
  }

  const planDef = usageData ? PLAN_DEFINITIONS[usageData.plan] : null;
  const statusBadgeClass = usageData
    ? usageData.isExpired || usageData.planStatus === 'expired'
      ? 'err'
      : usageData.planStatus === 'trialing'
        ? 'warn'
        : 'ok'
    : 'muted';

  const countdownDate =
    usageData?.planStatus === 'trialing'
      ? usageData.trialEndsAt
      : usageData?.planStatus === 'active'
        ? usageData.planExpiresAt
        : null;
  const remainingLabel = formatRemainingDays(countdownDate);
  const formattedEndDate = countdownDate
    ? new Date(countdownDate).toLocaleDateString('id-ID', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : null;

  const canStartTrial = Boolean(usageData && isOwner && usageData.plan === 'free');
  const upgradeTargetIsHttp = UPGRADE_CTA_URL.startsWith('http');

  return (
    <div id="paket-penggunaan" class="card stack settings-templates" style="grid-column: 1 / -1;">
      <div class="row" style="justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:12px">
        <div>
          <h2>Paket & Penggunaan</h2>
          <p class="muted small">
            {workspaceName ? `Workspace aktif: ${workspaceName}. ` : ''}
            Pantau kuota tim, akun sosial, posting harian, dan API.
          </p>
        </div>
        {usageData && planDef && (
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <span class="badge">{planDef.name} · {formatPlanPriceIdr(planDef.priceIdrMonthly)}</span>
            <span class={`badge ${statusBadgeClass}`}>
              {getPlanStatusLabel(usageData.planStatus, usageData.isExpired)}
            </span>
          </div>
        )}
      </div>

      {err && <div class="alert error" role="alert">{err}</div>}
      {msg && <div class="alert ok" role="status">{msg}</div>}
      {error && <div class="alert error" role="alert">{(error as any).message || 'Gagal memuat info paket.'}</div>}

      {isLoading ? (
        <p class="muted small">Memuat informasi paket dan penggunaan...</p>
      ) : !usageData ? (
        <p class="muted small">Pilih workspace untuk melihat penggunaan paket.</p>
      ) : (
        <>
          {usageData.isExpired && (
            <div class="alert error" role="status">
              Masa paket atau uji coba {PLAN_DEFINITIONS[usageData.rawPlan].name} telah berakhir. Workspace saat ini menggunakan batas paket Free.
            </div>
          )}

          {!usageData.isExpired && formattedEndDate && remainingLabel && (
            <div class="small muted">
              {usageData.planStatus === 'trialing' ? 'Uji coba berakhir' : 'Paket berlaku hingga'}{' '}
              <strong>{formattedEndDate}</strong> ({remainingLabel}).
            </div>
          )}

          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px">
            <UsageMeter
              label="Tim / Pengguna"
              used={usageData.usage.users}
              limit={usageData.limits.maxUsers}
            />
            <UsageMeter
              label="Akun Sosial Media"
              used={usageData.usage.socialAccounts}
              limit={usageData.limits.maxSocialAccounts}
            />
            <UsageMeter
              label="Post Hari Ini"
              used={usageData.usage.postsToday}
              limit={usageData.limits.maxPostsPerDay}
            />
            <UsageMeter
              label="API Keys"
              used={usageData.usage.apiKeys}
              limit={usageData.limits.maxApiKeys}
            />
            <UsageMeter
              label="Request API Bulan Ini"
              used={usageData.usage.apiRequestsThisMonth}
              limit={usageData.usage.apiRequestsLimit}
              formatNumber
            />
            <UsageMeter
              label="Publikasi Bulan Ini"
              used={usageData.usage.publicationsThisMonth ?? 0}
              limit={usageData.limits.maxPublicationsPerMonth}
              formatNumber
            />
            <UsageMeter
              label="Jadwal Aktif"
              used={usageData.usage.activeScheduledPublications ?? 0}
              limit={usageData.limits.maxActiveScheduledPublications}
              formatNumber
            />
            <UsageMeter
              label="Kredit AI Bulan Ini"
              used={usageData.usage.aiCreditsUsedThisMonth ?? 0}
              limit={usageData.limits.maxAiCreditsPerMonth}
              formatNumber
            />
            <UsageMeter
              label="Penyimpanan Media"
              used={usageData.usage.storageBytesUsed ?? 0}
              limit={usageData.limits.maxStorageBytes}
              formatBytes
            />
          </div>

          <div class="row" style="justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;padding-top:4px">
            <div class="row" style="gap:8px;flex-wrap:wrap">
              {canStartTrial &&
                (['plus', 'pro'] as const).map((tier) => {
                  const def = PLAN_DEFINITIONS[tier];
                  const alreadyUsed = usageData.trialUsedPlans.includes(tier);
                  return (
                    <button
                      key={tier}
                      type="button"
                      class="btn"
                      disabled={alreadyUsed || trialBusy !== null}
                      onClick={() => void activateTrial(tier)}
                      title={alreadyUsed ? `Uji coba ${def.name} sudah pernah digunakan.` : undefined}
                    >
                      {trialBusy === tier
                        ? 'Mengaktifkan...'
                        : alreadyUsed
                          ? `Uji Coba ${def.name} Terpakai`
                          : `Mulai Uji Coba 14 Hari — ${def.name} (${formatPlanPriceIdr(def.priceIdrMonthly)})`}
                    </button>
                  );
                })}
              {!isOwner && usageData.plan === 'free' && (
                <span class="small muted">Hanya owner workspace yang dapat memulai uji coba atau upgrade paket.</span>
              )}
            </div>

            <a
              class="btn primary"
              href={UPGRADE_CTA_URL}
              target={upgradeTargetIsHttp ? '_blank' : undefined}
              rel={upgradeTargetIsHttp ? 'noopener noreferrer' : undefined}
            >
              Upgrade Paket
            </a>
          </div>
        </>
      )}
    </div>
  );
}

function formatBytesLabel(bytes: number): string {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = value / 1024;
  let unit = 0;
  while (v >= 1024 && unit < units.length - 1) {
    v /= 1024;
    unit++;
  }
  return `${v.toFixed(v >= 10 ? 0 : 1)} ${units[unit]}`;
}

function UsageMeter({
  label,
  used,
  limit,
  formatNumber = false,
  formatBytes = false,
}: {
  label: string;
  used: number;
  limit: number | null;
  formatNumber?: boolean;
  formatBytes?: boolean;
}) {
  const fmt = (v: number) =>
    formatBytes
      ? formatBytesLabel(v)
      : formatNumber
        ? v.toLocaleString('id-ID')
        : String(v);
  const pct = limit && limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const barColor =
    limit !== null && used >= limit
      ? '#DC2626'
      : limit !== null && pct >= 80
        ? '#D97706'
        : 'var(--primary)';

  return (
    <div class="tz-item" style="flex-direction:column;align-items:stretch;gap:6px">
      <div class="row" style="justify-content:space-between;gap:8px">
        <span class="small muted">{label}</span>
        <strong class="small">
          {fmt(used)} / {limit === null ? 'Tanpa batas' : fmt(limit)}
        </strong>
      </div>
      {limit !== null && (
        <div style="height:6px;border-radius:999px;background:#E5E7EB;overflow:hidden">
          <div style={`height:100%;width:${pct}%;background:${barColor};border-radius:999px;transition:width .2s ease`} />
        </div>
      )}
    </div>
  );
}


function formatIdr(amount: number): string {
  return `Rp ${Number(amount || 0).toLocaleString('id-ID')}`;
}

function paymentStatusLabel(status: string): string {
  const map: Record<string, string> = {
    pending: 'Menunggu pembayaran',
    processing: 'Diproses',
    succeeded: 'Berhasil',
    failed: 'Gagal',
    expired: 'Kedaluwarsa',
    canceled: 'Dibatalkan',
    refunded: 'Refund',
  };
  return map[status] || status;
}

function paymentStatusBadgeClass(status: string): string {
  if (status === 'succeeded') return 'ok';
  if (status === 'pending' || status === 'processing') return 'warn';
  if (status === 'failed' || status === 'expired' || status === 'canceled') return 'err';
  return 'muted';
}

function BillingSection() {
  const { data: meData } = useSWR('/v1/me', (p) => api<MeResponse>(p));
  const workspaceId = meData?.workspace?.id;
  const workspaceRole = meData?.workspace?.role;
  const isOwner = workspaceRole === 'owner';

  const [summary, setSummary] = useState<BillingSummary | null>(null);
  const [payments, setPayments] = useState<BillingPayment[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [plan, setPlan] = useState<'plus' | 'pro'>('plus');
  const [interval, setInterval] = useState<'monthly' | 'yearly'>('monthly');

  async function load() {
    if (!workspaceId) return;
    setLoading(true);
    try {
      const [s, p] = await Promise.all([
        getBillingSummary(workspaceId),
        getBillingPayments(workspaceId),
      ]);
      setSummary(s.billing);
      setPayments(p.payments ?? []);
      if (s.billing?.plan === 'plus' || s.billing?.plan === 'pro') setPlan(s.billing.plan);
      if (s.billing?.billingInterval === 'monthly' || s.billing?.billingInterval === 'yearly') setInterval(s.billing.billingInterval);
      return p.payments ?? [];
    } catch (e: any) {
      setErr(e?.message || 'Gagal memuat data billing.');
      return [];
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, [workspaceId]);

  // Handle return from Midtrans Snap finish redirect.
  useEffect(() => {
    if (!workspaceId) return;
    const params = new URLSearchParams(window.location.search);
    const orderId = params.get('order_id');
    const paymentState = params.get('payment');
    if (!orderId || !paymentState) return;
    (async () => {
      setMsg('Memeriksa status pembayaran...');
      try {
        const list = await load();
        const match = (list || []).find((p) => p.provider_order_id === orderId);
        if (match) {
          await reconcileBillingPayment(workspaceId, match.id);
          await load();
          setMsg('Status pembayaran diperbarui. Ringkasan tagihan menunjukkan paket aktif dan perubahan yang dijadwalkan.');
        } else {
          setMsg('Kembali dari pembayaran. Riwayat pembayaran akan diperbarui saat data tersedia.');
        }
      } catch (e: any) {
        setErr(e?.message || 'Gagal memeriksa status pembayaran setelah kembali dari Midtrans.');
      } finally {
        // clean URL params
        const url = new URL(window.location.href);
        url.searchParams.delete('order_id');
        url.searchParams.delete('payment');
        window.history.replaceState({}, '', url.pathname + (url.search ? url.search : '') + url.hash);
      }
    })();
  }, [workspaceId]);

  async function onCheckout(e: Event) {
    e.preventDefault();
    if (!workspaceId) return;
    setErr(''); setMsg(''); setBusy('checkout');
    try {
      const res = await createBillingCheckout(workspaceId, { plan, billingInterval: interval, billingMode: 'manual' });
      setMsg('Transaksi dibuat. Mengarahkan ke halaman pembayaran Midtrans...');
      window.location.href = res.payment.redirectUrl;
    } catch (e: any) {
      setErr(e?.message || 'Gagal membuat transaksi pembayaran.');
    } finally {
      setBusy('');
    }
  }

  async function onReconcile(paymentId: string) {
    if (!workspaceId) return;
    setErr(''); setMsg(''); setBusy(`reconcile:${paymentId}`);
    try {
      const res = await reconcileBillingPayment(workspaceId, paymentId);
      setMsg(`Status pembayaran: ${paymentStatusLabel(res.status)}.`);
      await load();
    } catch (e: any) {
      setErr(e?.message || 'Gagal memeriksa status pembayaran.');
    } finally {
      setBusy('');
    }
  }

  async function onCancelPayment(payment: BillingPayment) {
    if (!workspaceId) return;
    if (!confirm('Batalkan pembayaran?\n\nTransaksi pembayaran ini akan dibatalkan. Paket berlangganan Anda tidak akan berubah.')) return;
    setErr(''); setMsg(''); setBusy(`cancel-payment:${payment.id}`);
    try {
      const res = await cancelBillingPayment(workspaceId, payment.id);
      setMsg(res.status === 'canceled'
        ? 'Transaksi pembayaran dibatalkan. Paket langganan Anda tidak berubah.'
        : `Status pembayaran: ${paymentStatusLabel(res.status)}.`);
      await load();
    } catch (e: any) {
      setErr(e?.message || 'Gagal membatalkan pembayaran. Silakan periksa status transaksi.');
    } finally {
      setBusy('');
    }
  }

  async function onChangePaymentMethod(payment: BillingPayment) {
    if (!workspaceId) return;
    if (!confirm('Ubah metode pembayaran?\n\nTransaksi sebelumnya akan dibatalkan dan Anda akan diarahkan kembali untuk memilih metode pembayaran yang baru.')) return;
    setErr(''); setMsg(''); setBusy(`change-method:${payment.id}`);
    try {
      const res = await changeBillingPaymentMethod(workspaceId, payment.id);
      setMsg('Transaksi sebelumnya dibatalkan. Mengarahkan ke pembayaran baru...');
      window.location.href = res.payment.redirectUrl;
    } catch (e: any) {
      setErr(e?.message || 'Gagal mengubah metode pembayaran. Silakan periksa status transaksi lalu coba lagi.');
      await load();
    } finally {
      setBusy('');
    }
  }

  async function onCancelRenewal() {
    if (!workspaceId) return;
    if (!confirm('Batalkan perpanjangan paket? Akses tetap aktif sampai akhir periode berjalan.')) return;
    setErr(''); setMsg(''); setBusy('cancel');
    try {
      const res = await cancelBillingRenewal(workspaceId);
      setMsg(res.message || 'Perpanjangan dibatalkan.');
      await load();
    } catch (e: any) {
      setErr(e?.message || 'Gagal membatalkan perpanjangan.');
    } finally {
      setBusy('');
    }
  }

  const selectedPlan = PLAN_DEFINITIONS[plan];
  const selectedAmount = interval === 'yearly' ? selectedPlan.priceIdrYearly : selectedPlan.priceIdrMonthly;
  const canManage = isOwner;

  return (
    <div id="paket-tagihan" class="card stack settings-templates" style="grid-column: 1 / -1;">
      <div class="row" style="justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:12px">
        <div>
          <h2>Paket & Tagihan</h2>
          <p class="muted small">Kelola langganan Plus/Pro dengan pembayaran manual (Midtrans Snap, sandbox). Harga ditentukan server.</p>
        </div>
        {summary && (
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <span class="badge">{PLAN_DEFINITIONS[summary.plan]?.name || summary.plan}</span>
            <span class={`badge ${summary.planStatus === 'active' || summary.planStatus === 'trialing' ? 'ok' : (summary.planStatus as string) === 'past_due' ? 'warn' : 'muted'}`}>
              {summary.planStatus}
            </span>
          </div>
        )}
      </div>

      {err && <div class="alert error" role="alert">{err}</div>}
      {msg && <div class="alert ok" role="status">{msg}</div>}

      {loading && !summary ? (
        <p class="muted small">Memuat data tagihan...</p>
      ) : (
        <>
          {summary && (
            <div class="tz-list" style="margin-top:4px">
              <div class="tz-item"><span class="muted">Mode billing</span><strong>{summary.billingMode === 'automatic' ? 'Otomatis' : 'Manual'}</strong></div>
              <div class="tz-item"><span class="muted">Interval</span><strong>{summary.billingInterval === 'yearly' ? 'Tahunan' : summary.billingInterval === 'monthly' ? 'Bulanan' : '-'}</strong></div>
              <div class="tz-item"><span class="muted">Periode aktif</span><strong>{summary.currentPeriodEnd ? new Date(summary.currentPeriodEnd).toLocaleDateString('id-ID', { day:'numeric', month:'short', year:'numeric' }) : '-'}</strong></div>
              <div class="tz-item"><span class="muted">Perpanjangan</span><strong>{summary.cancelAtPeriodEnd ? 'Akan dibatalkan di akhir periode' : 'Aktif (manual)'}</strong></div>
              {summary.scheduledPlanId && (
                <div class="tz-item"><span class="muted">Paket berikutnya</span><strong>
                  {(PLAN_DEFINITIONS[summary.scheduledPlanId]?.name || summary.scheduledPlanId)} mulai {summary.scheduledPlanStartsAt
                    ? new Date(summary.scheduledPlanStartsAt).toLocaleDateString('id-ID', { day:'numeric', month:'short', year:'numeric' })
                    : 'setelah periode aktif'}
                </strong></div>
              )}
            </div>
          )}

          {!canManage && (
            <p class="small muted">Hanya owner billing account yang dapat melakukan checkout/pembayaran. Kamu masih bisa melihat status paket di atas.</p>
          )}

          <form class="stack" onSubmit={onCheckout} style="gap:10px;max-width:720px">
            <h3 style="margin:4px 0 0;font-size:15px">Bayar / Perpanjang (Manual)</h3>
            <div class="row" style="gap:10px;flex-wrap:wrap;align-items:flex-end">
              <label style="min-width:180px">Paket
                <select value={plan} onChange={(e) => setPlan((e.target as HTMLSelectElement).value as 'plus' | 'pro')} disabled={!canManage || busy === 'checkout'}>
                  <option value="plus">Plus — {formatIdr(PLAN_DEFINITIONS.plus.priceIdrMonthly)}/bln</option>
                  <option value="pro">Pro — {formatIdr(PLAN_DEFINITIONS.pro.priceIdrMonthly)}/bln</option>
                </select>
              </label>
              <label style="min-width:180px">Interval
                <select value={interval} onChange={(e) => setInterval((e.target as HTMLSelectElement).value as 'monthly' | 'yearly')} disabled={!canManage || busy === 'checkout'}>
                  <option value="monthly">Bulanan</option>
                  <option value="yearly">Tahunan (2 bulan gratis)</option>
                </select>
              </label>
              <div style="min-width:180px">
                <div class="small muted">Total</div>
                <div style="font-weight:700;font-size:18px">{formatIdr(selectedAmount)}</div>
              </div>
            </div>
            <p class="small muted" style="margin:0">Mode otomatis belum aktif. Kamu akan diarahkan ke Midtrans Snap untuk menyelesaikan pembayaran manual.</p>
            <div class="row" style="gap:8px;flex-wrap:wrap">
              <button class="btn primary" type="submit" disabled={!canManage || busy === 'checkout' || !!summary?.scheduledPlanId}>
                {busy === 'checkout' ? 'Membuat transaksi...' : 'Lanjut ke Pembayaran'}
              </button>
              <button class="btn" type="button" disabled={!canManage || busy === 'cancel' || !!summary?.cancelAtPeriodEnd} onClick={() => void onCancelRenewal()}>
                {busy === 'cancel' ? 'Memproses...' : summary?.cancelAtPeriodEnd ? 'Perpanjangan sudah dibatalkan' : 'Batalkan Perpanjangan'}
              </button>
            </div>
          </form>

          <div style="margin-top:8px">
            <h3 style="margin:0 0 8px;font-size:15px">Riwayat Pembayaran</h3>
            <p class="small muted" style="margin:0 0 10px">Untuk transaksi yang masih menunggu, Anda bisa melanjutkan pembayaran, mengganti metode, atau membatalkannya. Membatalkan transaksi pembayaran tidak mengubah paket langganan yang sudah aktif.</p>
            {payments.length === 0 ? (
              <p class="muted small">Belum ada transaksi pembayaran.</p>
            ) : (
              <div class="stack" style="gap:10px">
                {payments.map((p) => (
                  <div key={p.id} class="tz-item" style="align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap">
                    <div style="min-width:0">
                      <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center">
                        <strong>{(PLAN_DEFINITIONS[p.plan_id]?.name || p.plan_id)} · {p.billing_interval === 'yearly' ? 'Tahunan' : 'Bulanan'}</strong>
                        <span class={`badge ${paymentStatusBadgeClass(p.status)}`}>{paymentStatusLabel(p.status)}</span>
                      </div>
                      <div class="small muted" style="margin-top:4px">
                        {formatIdr(p.amount_idr)} · Order {p.provider_order_id} · {new Date(p.created_at).toLocaleString('id-ID')}
                      </div>
                      {p.paid_at && <div class="small muted">Dibayar: {new Date(p.paid_at).toLocaleString('id-ID')}</div>}
                      {p.failure_reason && <div class="small" style="color:#b91c1c;margin-top:4px">{p.failure_reason}</div>}
                    </div>
                    <div class="row" style="flex-shrink:0;gap:8px;flex-wrap:wrap;justify-content:flex-end;max-width:100%">
                      {(p.status === 'pending' || p.status === 'processing') && (
                        <button class="btn" type="button" disabled={!canManage || !!busy} onClick={() => void onReconcile(p.id)}>
                          {busy === `reconcile:${p.id}` ? 'Memeriksa...' : 'Periksa Status'}
                        </button>
                      )}
                      {(p.status === 'pending' || p.status === 'processing') && p.checkout_url && (
                        <a class={`btn${(!canManage || !!busy) ? ' disabled' : ''}`} href={!canManage || !!busy ? undefined : p.checkout_url} target={(!canManage || !!busy) ? undefined : '_blank'} rel="noopener noreferrer" aria-disabled={!canManage || !!busy ? 'true' : undefined} onClick={(e) => { if (!canManage || !!busy) e.preventDefault(); }}>
                          Lanjutkan Pembayaran
                        </a>
                      )}
                      {(p.status === 'pending' || p.status === 'processing') && canManage && (
                        <button class="btn" type="button" disabled={!!busy} onClick={() => void onChangePaymentMethod(p)}>
                          {busy === `change-method:${p.id}` ? 'Memproses...' : 'Ubah Metode Pembayaran'}
                        </button>
                      )}
                      {(p.status === 'pending' || p.status === 'processing') && canManage && (
                        <button class="btn danger" type="button" disabled={!!busy} onClick={() => void onCancelPayment(p)}>
                          {busy === `cancel-payment:${p.id}` ? 'Membatalkan...' : 'Batalkan Pembayaran'}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
function WorkspaceSection() {
  const { mutate: mutateCache } = useSWRConfig();
  const { data: meData } = useSWR('/v1/me', (p) => api<MeResponse>(p));
  const { data, error, isLoading, mutate } = useSWR('/v1/workspaces', (p) => api<{ workspaces: import('../lib/types').Workspace[] }>(p));
  const [name, setName] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [limitHit, setLimitHit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'admin'|'member'>('member');
  const [inviteToken, setInviteToken] = useState('');
  const [selectedId, setSelectedId] = useState<string>('');
  const workspaces = data?.workspaces ?? [];
  const activeWorkspaceId = meData?.workspace?.id;
  const active = workspaces.find((w) => w.id === (selectedId || activeWorkspaceId)) ?? workspaces[0];
  const canManage = active?.role === 'owner' || active?.role === 'admin';
  const canCreateWorkspace = workspaces.some((w) => {
    const plan = String(w.plan ?? '');
    return w.ownerUserId === meData?.profile.id && (plan === 'plus' || plan === 'standard' || plan === 'pro');
  });
  const canInvite = canManage && ['plus', 'standard', 'pro'].includes(String(active?.plan ?? ''));

  const membersKey = active?.id ? `/v1/workspaces/${active.id}/members` : null;
  const invitesKey = active?.id && canManage ? `/v1/workspaces/${active.id}/invitations` : null;
  const { data: membersData, mutate: mutateMembers } = useSWR(membersKey, (p) => api<{ members: import('../lib/types').WorkspaceMember[] }>(p));
  const { data: invitesData, mutate: mutateInvites } = useSWR(invitesKey, (p) => api<{ invitations: import('../lib/types').WorkspaceInvitation[] }>(p));

  useEffect(() => {
    if (selectedId) return;
    const preferred = activeWorkspaceId ?? workspaces[0]?.id;
    if (preferred) setSelectedId(preferred);
  }, [activeWorkspaceId, workspaces.length, selectedId]);

  async function createWorkspace(e: Event) {
    e.preventDefault(); setMsg(''); setErr(''); setLimitHit(false); setInviteToken('');
    if (!name.trim()) { setErr('Nama workspace wajib diisi.'); return; }
    setBusy(true);
    try { await api('/v1/workspaces', { method:'POST', body: JSON.stringify({ name: name.trim() }) }); setName(''); setMsg('Workspace dibuat.'); await mutate(); }
    catch (e:any) {
      setErr(e.message || 'Gagal membuat workspace.');
      setLimitHit(e instanceof ApiError && (e.status === 403 || e.status === 409));
    }
    finally { setBusy(false); }
  }
  async function switchWorkspace(id: string) {
    setMsg(''); setErr(''); setLimitHit(false); setBusy(true);
    try {
      await api(`/v1/workspaces/${id}/activate`, { method:'POST' });
      setSelectedId(id);
      setMsg('Workspace aktif diganti.');
      await mutateCache((key) => typeof key === 'string' && key.startsWith('/v1/'));
    }
    catch (e:any) { setErr(e.message || 'Gagal mengganti workspace.'); }
    finally { setBusy(false); }
  }
  async function invite(e: Event) {
    e.preventDefault(); if (!active) return; setMsg(''); setErr(''); setLimitHit(false); setInviteToken(''); setBusy(true);
    try { const res = await api<{ invitation: any; inviteToken: string }>(`/v1/workspaces/${active.id}/invitations`, { method:'POST', body: JSON.stringify({ email: inviteEmail.trim(), role: inviteRole }) }); setInviteEmail(''); setInviteToken(res.inviteToken); setMsg('Undangan dibuat. Salin token undangan dan kirim ke user.'); await Promise.all([mutateInvites(), mutateCache(`/v1/workspaces/${active.id}/usage`)]); }
    catch (e:any) {
      setErr(e.message || 'Gagal membuat undangan.');
      setLimitHit(e instanceof ApiError && (e.status === 403 || e.status === 409));
    }
    finally { setBusy(false); }
  }
  async function removeMember(userId: string) {
    if (!active || !confirm('Hapus member ini dari workspace?')) return;
    setMsg(''); setErr(''); setBusy(true);
    try { await api(`/v1/workspaces/${active.id}/members/${userId}`, { method:'DELETE' }); setMsg('Member dihapus.'); await Promise.all([mutateMembers(), mutateCache(`/v1/workspaces/${active.id}/usage`)]); }
    catch (e:any) { setErr(e.message || 'Gagal menghapus member.'); }
    finally { setBusy(false); }
  }

  return (
    <div id="workspace-tim" class="card stack settings-templates" style="grid-column: 1 / -1;">
      <div>
        <h2>Workspace & Tim</h2>
        <p class="muted small">Workspace memisahkan akun sosial, posting, media, dan token agen. Akses selalu dicek di server.</p>
      </div>
      {error && <div class="alert error">{(error as any).message}</div>}
      {err && (
        <div class="alert error" role="alert">
          {err}{' '}
          {limitHit && <a href="#paket-penggunaan" style="font-weight:700;text-decoration:underline">Lihat Paket & Upgrade</a>}
        </div>
      )}
      {msg && <div class="alert ok">{msg}</div>}
      {isLoading ? <p class="muted small">Memuat workspace...</p> : (
        <div class="settings-templates-grid">
          <div class="stack" style="gap:10px">
            {canCreateWorkspace ? (
              <form class="row" onSubmit={createWorkspace}>
                <input type="text" value={name} maxLength={80} placeholder="Nama workspace baru" onInput={(e) => setName((e.target as HTMLInputElement).value)} />
                <button class="btn primary" type="submit" disabled={busy}>Buat workspace</button>
              </form>
            ) : active?.plan === 'free' ? (
              <p class="muted small">Paket Free menggunakan satu workspace Personal. Upgrade untuk membuat workspace tambahan.</p>
            ) : null}
            <AcceptInvite onAccepted={async()=>{ await mutate(); }} />
            <div class="stack" style="gap:8px">
              {workspaces.map((w) => (
                <div key={w.id} class={`tz-item ${active?.id===w.id ? 'active' : ''}`} style="justify-content:space-between;gap:12px">
                  <div>
                    <div style="font-weight:700">{w.name} {w.isPersonal ? <span class="muted small">(Personal)</span> : null}</div>
                    <div class="small muted">Role: {w.role}</div>
                  </div>
                  <button class="btn" type="button" disabled={busy} onClick={() => void switchWorkspace(w.id)}>{active?.id===w.id ? 'Aktif' : 'Pakai'}</button>
                </div>
              ))}
            </div>
            {active && canInvite && (
              <form class="stack" style="gap:8px" onSubmit={invite}>
                <h3 style="margin:8px 0 0;font-size:15px">Undang member</h3>
                <label>Email <input type="email" value={inviteEmail} onInput={(e)=>setInviteEmail((e.target as HTMLInputElement).value)} placeholder="email@contoh.com" /></label>
                <label>Role
                  <select value={inviteRole} onChange={(e)=>setInviteRole((e.target as HTMLSelectElement).value as any)}>
                    <option value="member">member</option>
                    <option value="admin">admin</option>
                  </select>
                </label>
                <div class="row"><button class="btn" type="submit" disabled={busy}>Buat undangan</button></div>
                {inviteToken && <div class="alert ok">Token undangan (sekali tampil): <code style="word-break:break-all">{inviteToken}</code></div>}
              </form>
            )}
          </div>
          <div class="stack" style="gap:10px">
            <h3 style="margin:0;font-size:15px">Member workspace</h3>
            {!active ? <p class="muted small">Pilih workspace.</p> : (membersData?.members ?? []).length === 0 ? <p class="muted small">Belum ada data member.</p> : (
              <div class="stack" style="gap:8px">
                {(membersData?.members ?? []).map((m) => (
                  <div key={m.userId} class="tz-item" style="justify-content:space-between;gap:12px">
                    <div style="min-width:0">
                      <div style="font-weight:700">{m.fullName || m.email || m.userId}</div>
                      <div class="small muted">{m.email} · {m.role}</div>
                    </div>
                    {canManage && m.role !== 'owner' && <button class="btn danger" type="button" disabled={busy} onClick={() => void removeMember(m.userId)}>Hapus</button>}
                  </div>
                ))}
              </div>
            )}
            {canManage && invitesData?.invitations?.length ? (
              <>
                <h3 style="margin:8px 0 0;font-size:15px">Undangan</h3>
                <div class="stack" style="gap:8px">
                  {invitesData.invitations.map((inv) => (
                    <div key={inv.id} class="tz-item" style="justify-content:space-between;gap:12px">
                      <div><div style="font-weight:700">{inv.email}</div><div class="small muted">{inv.role} · {inv.status}</div></div>
                    </div>
                  ))}
                </div>
              </>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

function AcceptInvite({ onAccepted }: { onAccepted: () => Promise<void> }) {
  const [token, setToken] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: Event) {
    e.preventDefault(); setMsg(''); setErr(''); if (!token.trim()) return;
    setBusy(true);
    try { await api('/v1/workspaces/invitations/accept', { method:'POST', body: JSON.stringify({ token: token.trim() }) }); setToken(''); setMsg('Undangan diterima.'); await onAccepted(); }
    catch (e:any) { setErr(e.message || 'Gagal menerima undangan.'); }
    finally { setBusy(false); }
  }
  return (
    <form class="stack" style="gap:8px" onSubmit={submit}>
      <h3 style="margin:8px 0 0;font-size:15px">Terima undangan</h3>
      {err && <div class="alert error">{err}</div>}
      {msg && <div class="alert ok">{msg}</div>}
      <label>Token undangan <input type="text" value={token} onInput={(e)=>setToken((e.target as HTMLInputElement).value)} placeholder="Tempel token undangan" /></label>
      <div class="row"><button class="btn" type="submit" disabled={busy}>Terima</button></div>
    </form>
  );
}

function AgentTokensSection() {
  const { mutate: mutateCache } = useSWRConfig();
  const { data: wsData } = useSWR('/v1/workspaces', (p) => api<{ workspaces: import('../lib/types').Workspace[] }>(p));
  const workspaces = wsData?.workspaces ?? [];
  const [selectedId, setSelectedId] = useState('');
  useEffect(() => { if (!selectedId && workspaces[0]) setSelectedId(workspaces[0].id); }, [workspaces.length]);
  const active = workspaces.find((w) => w.id === selectedId) ?? workspaces[0];
  const canManage = active?.role === 'owner' || active?.role === 'admin';
  const key = active?.id && canManage ? `/v1/workspaces/${active.id}/agent-tokens` : null;
  const { data, error, isLoading, mutate } = useSWR(key, (p) => api<{ tokens: import('../lib/types').AgentToken[] }>(p));
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<string[]>(['read']);
  const [rawToken, setRawToken] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [limitHit, setLimitHit] = useState(false);
  const [busy, setBusy] = useState(false);

  function toggleScope(s: string) {
    setScopes((prev) => prev.includes(s) ? prev.filter((x)=>x!==s) : [...prev, s]);
  }
  async function createToken(e: Event) {
    e.preventDefault(); if (!active) return; setErr(''); setLimitHit(false); setMsg(''); setRawToken('');
    if (!name.trim() || scopes.length === 0) { setErr('Nama token dan minimal 1 scope wajib diisi.'); return; }
    setBusy(true);
    try {
      const res = await api<{ token: any; rawToken: string }>(`/v1/workspaces/${active.id}/agent-tokens`, { method:'POST', body: JSON.stringify({ name: name.trim(), scopes }) });
      setRawToken(res.rawToken); setName(''); setScopes(['read']); setMsg('Token dibuat. Salin sekarang — token asli tidak akan ditampilkan lagi.');
      await Promise.all([mutate(), mutateCache(`/v1/workspaces/${active.id}/usage`)]);
    } catch (e:any) {
      setErr(e.message || 'Gagal membuat token.');
      setLimitHit(e instanceof ApiError && (e.status === 403 || e.status === 409));
    }
    finally { setBusy(false); }
  }
  async function revoke(id: string) {
    if (!active || !confirm('Cabut token ini? Agen yang memakai token ini akan langsung kehilangan akses.')) return;
    setErr(''); setLimitHit(false); setMsg(''); setBusy(true);
    try { await api(`/v1/workspaces/${active.id}/agent-tokens/${id}/revoke`, { method:'POST' }); setMsg('Token dicabut.'); await Promise.all([mutate(), mutateCache(`/v1/workspaces/${active.id}/usage`)]); }
    catch (e:any) { setErr(e.message || 'Gagal mencabut token.'); }
    finally { setBusy(false); }
  }

  return (
    <div id="integrasi-agen" class="card stack settings-templates" style="grid-column: 1 / -1;">
      <div>
        <h2>Token Akses Agen (MCP)</h2>
        <p class="muted small">Token ini dipakai agen eksternal (ChatGPT/Claude/Gemini/n8n/dll) untuk mengakses Postinger lewat MCP. Perlakukan seperti password. Token hanya ditampilkan sekali saat dibuat.</p>
      </div>
      {err && (
        <div class="alert error" role="alert">
          {err}{' '}
          {limitHit && <a href="#paket-penggunaan" style="font-weight:700;text-decoration:underline">Lihat Paket & Upgrade</a>}
        </div>
      )}
      {msg && <div class="alert ok">{msg}</div>}
      {error && <div class="alert error">{(error as any).message}</div>}
      <div class="settings-templates-grid">
        <div class="stack" style="gap:10px">
          <label>Workspace
            <select value={active?.id || ''} onChange={(e)=>setSelectedId((e.target as HTMLSelectElement).value)}>
              {workspaces.map((w)=><option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </label>
          {!canManage ? <p class="muted small">Hanya owner/admin yang bisa mengelola token.</p> : (
            <form class="stack" style="gap:8px" onSubmit={createToken}>
              <label>Nama token <input type="text" value={name} maxLength={80} placeholder="Contoh: n8n produksi" onInput={(e)=>setName((e.target as HTMLInputElement).value)} /></label>
              <div>
                <div class="small muted" style="margin-bottom:6px">Scope</div>
                <div class="row">
                  {['read', 'draft', 'schedule', 'publish'].map((s) => (
                    <label key={s} style="display:flex;align-items:center;gap:6px"><input type="checkbox" checked={scopes.includes(s)} onChange={()=>toggleScope(s)} /> {s}</label>
                  ))}
                </div>
              </div>
              <div class="row"><button class="btn primary" type="submit" disabled={busy}>Buat token</button></div>
            </form>
          )}
          {rawToken && (
            <div class="alert" style="background:#fff7ed;border:1px solid #fdba74;color:#9a3412">
              <div style="font-weight:700;margin-bottom:6px">Token baru (salin sekarang)</div>
              <code style="word-break:break-all">{rawToken}</code>
            </div>
          )}
        </div>
        <div class="stack" style="gap:10px">
          <h3 style="margin:0;font-size:15px">Token aktif/riwayat</h3>
          {isLoading ? <p class="muted small">Memuat token...</p> : !canManage ? <p class="muted small">Tidak ada akses.</p> : (data?.tokens ?? []).length === 0 ? <p class="muted small">Belum ada token agen.</p> : (
            <div class="stack" style="gap:8px;max-height:320px;overflow:auto;padding-right:4px">
              {(data?.tokens ?? []).map((t) => (
                <div key={t.id} class="tz-item" style="justify-content:space-between;gap:12px">
                  <div style="min-width:0">
                    <div style="font-weight:700">{t.name} <span class="muted small">({t.token_prefix}…)</span></div>
                    <div class="small muted">Scope: {t.scopes.join(', ')} {t.revoked_at ? '· dicabut' : ''} {t.expires_at ? `· exp ${new Date(t.expires_at).toLocaleString('id-ID')}` : ''}</div>
                  </div>
                  {!t.revoked_at && <button class="btn danger" type="button" disabled={busy} onClick={() => void revoke(t.id)}>Cabut</button>}
                </div>
              ))}
            </div>
          )}
          <div class="small muted" style="margin-top:8px">
            Endpoint MCP: <code>{(import.meta.env.PUBLIC_API_URL || 'https://api.postinger.id').replace(/\/$/, '')}/v1/mcp</code>
          </div>
        </div>
      </div>
    </div>
  );
}

function OAuthGrantsSection() {
  const { data: wsData } = useSWR('/v1/workspaces', (p) => api<{ workspaces: import('../lib/types').Workspace[] }>(p));
  const workspaces = wsData?.workspaces ?? [];
  const [selectedId, setSelectedId] = useState('');
  useEffect(() => { if (!selectedId && workspaces[0]) setSelectedId(workspaces[0].id); }, [workspaces.length]);
  const active = workspaces.find((w) => w.id === selectedId) ?? workspaces[0];
  const canManage = active?.role === 'owner' || active?.role === 'admin';
  const key = active?.id && canManage ? `/v1/workspaces/${active.id}/oauth-grants` : null;
  const { data, error, isLoading, mutate } = useSWR(key, (p) => api<{ grants: import('../lib/types').OAuthGrant[] }>(p));
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function revoke(id: string) {
    if (!active || !confirm('Cabut akses aplikasi OAuth ini? Aplikasi yang memakai grant ini akan langsung kehilangan akses.')) return;
    setErr(''); setMsg(''); setBusy(true);
    try {
      await api(`/v1/workspaces/${active.id}/oauth-grants/${id}/revoke`, { method: 'POST' });
      setMsg('Akses aplikasi OAuth dicabut.');
      await mutate();
    } catch (e: any) {
      setErr(e.message || 'Gagal mencabut akses aplikasi OAuth.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div id="aplikasi-terhubung" class="card stack settings-templates" style="grid-column: 1 / -1;">
      <div>
        <h2>Aplikasi MCP Terhubung (OAuth)</h2>
        <p class="muted small">Aplikasi eksternal yang diberi akses ke workspace melalui OAuth 2.1. Pencabutan akses langsung membatalkan token aktif aplikasi tersebut.</p>
      </div>
      {err && <div class="alert error">{err}</div>}
      {msg && <div class="alert ok">{msg}</div>}
      {error && <div class="alert error">{(error as any).message}</div>}
      <div class="stack" style="gap:10px">
        <label style="max-width:320px">Workspace
          <select value={active?.id || ''} onChange={(e) => setSelectedId((e.target as HTMLSelectElement).value)}>
            {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </label>
        {isLoading ? <p class="muted small">Memuat daftar aplikasi...</p> : !canManage ? <p class="muted small">Hanya owner/admin yang bisa mengelola aplikasi OAuth.</p> : (data?.grants ?? []).length === 0 ? <p class="muted small">Belum ada aplikasi OAuth yang terhubung.</p> : (
          <div class="stack" style="gap:8px;max-height:320px;overflow:auto;padding-right:4px">
            {(data?.grants ?? []).map((g) => (
              <div key={g.id} class="tz-item" style="justify-content:space-between;gap:12px">
                <div style="min-width:0">
                  <div style="font-weight:700">{g.client_name || g.client_id}</div>
                  <div class="small muted">
                    Scope: {g.scopes.join(', ')}
                    {g.revoked_at ? ' · dicabut' : ''}
                    {g.last_used_at ? ` · terakhir dipakai ${new Date(g.last_used_at).toLocaleString('id-ID')}` : ''}
                  </div>
                </div>
                {!g.revoked_at && (
                  <button class="btn danger" type="button" disabled={busy} onClick={() => void revoke(g.id)}>Cabut</button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
