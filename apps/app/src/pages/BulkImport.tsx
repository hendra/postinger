import { useMemo, useState } from 'preact/hooks';
import { Link } from 'wouter-preact';
import { Layout } from '../components/Layout';
import { Icon } from '../components/Icon';
import { api } from '../lib/api';
import {
  BULK_CSV_MAX_FILE_BYTES,
  BULK_IMPORT_GUIDANCE,
  BULK_POST_STATUS_BADGE,
  canSubmitDryRun,
  parseBulkCsvPreview,
  validateBulkCsvText,
  type BulkPostStatus,
} from '../lib/bulk-csv';
import { supabase } from '../lib/supabase';

type DryRunRow = {
  rowNumber: number;
  status: 'valid' | 'invalid';
  postStatus?: BulkPostStatus | null;
  errors: string[];
};
type DryRunResult = {
  ok: boolean;
  errors: string[];
  rows: DryRunRow[];
  summary: { total: number; valid: number; invalid: number; maxRows?: number; maxFileBytes?: number };
};
type ImportResult = { import: any; rows: any[]; duplicateImport: boolean };

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function StatusBadge({ postStatus }: { postStatus: BulkPostStatus | null | undefined }) {
  if (postStatus === undefined) {
    return <span class="muted">-</span>;
  }
  if (postStatus === null || !(postStatus in BULK_POST_STATUS_BADGE)) {
    return <span class="badge err">Tidak valid</span>;
  }
  const badge = BULK_POST_STATUS_BADGE[postStatus];
  return <span class={`badge ${badge.tone}`}>{badge.label}</span>;
}

export function BulkImport() {
  const [fileName, setFileName] = useState('');
  const [csv, setCsv] = useState('');
  const [dryRun, setDryRun] = useState<DryRunResult | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);

  const previewRows = useMemo(() => (csv ? parseBulkCsvPreview(csv) : []), [csv]);
  const previewByRow = useMemo(
    () => new Map(previewRows.map((row) => [row.rowNumber, row])),
    [previewRows]
  );

  async function downloadTemplate() {
    setErr('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const base = (import.meta.env.PUBLIC_API_URL as string || 'https://api.postinger.id').replace(/\/$/, '');
      const res = await fetch(`${base}/v1/bulk/template`, { headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {} });
      if (!res.ok) throw new Error('Gagal mengunduh template.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = 'postinger-bulk-template.csv'; a.click();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      setErr(e.message || 'Gagal mengunduh template.');
    }
  }

  async function onFile(e: Event) {
    const f = (e.target as HTMLInputElement).files?.[0];
    setDryRun(null); setResult(null); setErr(''); setMsg('');
    if (!f) { setCsv(''); setFileName(''); return; }
    if (f.size > BULK_CSV_MAX_FILE_BYTES) {
      setCsv('');
      setFileName('');
      setErr('Ukuran CSV maksimal 256 KB.');
      return;
    }
    const text = await f.text();
    const check = validateBulkCsvText(text);
    if (!check.ok) {
      setCsv('');
      setFileName(f.name);
      setErr(check.error || 'Jumlah baris CSV melebihi batas.');
      return;
    }
    setCsv(text);
    setFileName(f.name);
  }

  async function runDryRun() {
    setErr(''); setMsg(''); setResult(null);
    if (!csv.trim()) { setErr('Pilih file CSV dulu.'); return; }
    const check = validateBulkCsvText(csv);
    if (!check.ok) { setErr(check.error || 'Jumlah baris CSV melebihi batas.'); return; }
    setLoading(true);
    try {
      const res = await api<DryRunResult>('/v1/bulk/dry-run', { method: 'POST', body: JSON.stringify({ csv, fileName: fileName || 'import.csv' }) });
      setDryRun(res);
      if (res.errors?.length) setErr(res.errors.join(' '));
      else if (res.ok) setMsg(`Dry-run OK: ${res.summary.valid} baris valid dari ${res.summary.total}.`);
      else setMsg(`Dry-run selesai: ${res.summary.valid} valid, ${res.summary.invalid} bermasalah.`);
    } catch (e: any) {
      setErr(e.message || 'Gagal dry-run.');
    } finally { setLoading(false); }
  }

  async function doImport() {
    if (!dryRun || !dryRun.ok) return;
    if (!confirm(`Impor ${dryRun.summary.valid} baris yang valid? Import yang sama tidak akan diduplikasi.`)) return;
    setErr(''); setMsg(''); setImporting(true);
    try {
      const idempotencyKey = (await sha256Hex(csv)).slice(0, 64);
      const res = await api<ImportResult>('/v1/bulk/import', { method: 'POST', body: JSON.stringify({ csv, fileName: fileName || 'import.csv', idempotencyKey }) });
      setResult(res);
      if (res.duplicateImport) setMsg('Import ini sudah pernah diproses (idempotent). Tidak ada duplikasi.');
      else setMsg(`Import selesai. Dibuat: ${res.import?.created_count ?? 0}, gagal/ditolak: ${res.import?.failed_count ?? 0}.`);
    } catch (e: any) {
      setErr(e.message || 'Gagal impor.');
    } finally { setImporting(false); }
  }

  return (
    <Layout>
      <div class="page-header">
        <div>
          <h1>Impor CSV (Bulk)</h1>
          <p class="muted">{BULK_IMPORT_GUIDANCE}</p>
        </div>
        <Link href="/" class="btn">Kembali ke Antrian</Link>
      </div>

      {err && <div class="alert error" style="margin-bottom:16px" role="alert">{err}</div>}
      {msg && <div class="alert ok" style="margin-bottom:16px" role="status">{msg}</div>}

      <div class="card stack" style="margin-bottom:16px">
        <h2>1. Template & file</h2>
        <p class="small muted">Format: UTF-8 CSV. Kolom wajib: caption, scheduled_at, timezone, target_accounts, media_filename, youtube_title, youtube_privacy, tiktok_privacy, tiktok_music_consent. Kolom opsional: <code>status</code> (<code>draft</code>, <code>pending_approval</code>, <code>scheduled</code>) dan <code>media_urls</code>. Untuk baris <code>draft</code> (atau saat <code>status</code> &amp; <code>scheduled_at</code> kosong), <code>scheduled_at</code>, <code>timezone</code>, dan <code>target_accounts</code> bersifat opsional. <code>target_accounts</code> dipisah dengan <code>;</code> (contoh: <code>instagram:nama_akun</code> atau UUID akun).</p>
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <button type="button" class="btn" onClick={() => void downloadTemplate()}>Unduh template CSV</button>
        </div>
        <label>File CSV
          <input type="file" accept=".csv,text/csv" onChange={(e) => void onFile(e)} />
        </label>
        {fileName && (
          <p class="small muted">
            File: {fileName}
            {previewRows.length > 0 ? ` (${previewRows.length} baris data)` : ''}
          </p>
        )}
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <button type="button" class="btn primary" disabled={!canSubmitDryRun(csv, loading)} onClick={() => void runDryRun()}>{loading ? 'Memeriksa...' : 'Dry-run (cek tanpa membuat post)'}</button>
        </div>
      </div>

      {dryRun && (
        <div class="card stack" style="margin-bottom:16px">
          <h2>2. Hasil dry-run</h2>
          <div class="kpi-grid kpi-grid-3">
            <div class="kpi-card">
              <div class="kpi-top"><span class="kpi-label">Total Baris</span></div>
              <strong class="kpi-value">{dryRun.summary.total}</strong>
            </div>
            <div class="kpi-card">
              <div class="kpi-top"><span class="kpi-label">Valid</span><span class="kpi-icon ok"><Icon name="check" size={15} /></span></div>
              <strong class="kpi-value">{dryRun.summary.valid}</strong>
            </div>
            <div class="kpi-card">
              <div class="kpi-top"><span class="kpi-label">Bermasalah</span><span class={`kpi-icon ${dryRun.summary.invalid > 0 ? 'err' : 'muted'}`}><Icon name="alert" size={15} /></span></div>
              <strong class="kpi-value">{dryRun.summary.invalid}</strong>
            </div>
          </div>
          <p class="small muted">Dry-run tidak membuat posting atau upload.</p>
          <div style="overflow:auto">
            <table class="simple-table">
              <thead><tr><th>Baris</th><th>Status Post</th><th>Jadwal</th><th>Hasil</th><th>Error</th></tr></thead>
              <tbody>
                {dryRun.rows.map((r) => {
                  const preview = previewByRow.get(r.rowNumber);
                  const resolvedStatus = r.postStatus !== undefined ? r.postStatus : preview?.postStatus;
                  const schedText = preview?.scheduledAt || (resolvedStatus === 'draft' ? 'Tanpa jadwal' : '-');
                  return (
                    <tr key={r.rowNumber}>
                      <td>{r.rowNumber}</td>
                      <td><StatusBadge postStatus={resolvedStatus} /></td>
                      <td>{schedText}</td>
                      <td>{r.status === 'valid' ? 'Valid' : 'Error'}</td>
                      <td style={r.status === 'invalid' ? 'color:#b91c1c' : ''}>{r.errors.join('; ') || '-'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <button type="button" class="btn primary" disabled={!dryRun.ok || importing} onClick={() => void doImport()}>
              {importing ? 'Mengimpor...' : 'Konfirmasi impor baris valid'}
            </button>
            {!dryRun.ok && <span class="small muted">Perbaiki CSV lalu dry-run ulang sebelum impor.</span>}
          </div>
        </div>
      )}

      {result && (
        <div class="card stack">
          <h2>3. Hasil impor</h2>
          <p class="small muted">Status: <strong>{result.import?.status ?? '-'}</strong>{result.duplicateImport ? ' (duplikat/idempotent)' : ''}. Dibuat: {result.import?.created_count ?? 0}. Gagal/ditolak: {result.import?.failed_count ?? 0}.</p>
          <div style="overflow:auto">
            <table class="simple-table">
              <thead><tr><th>Baris</th><th>Status Post</th><th>Status Impor</th><th>Post ID</th><th>Pesan</th></tr></thead>
              <tbody>
                {(result.rows || []).map((r: any, i: number) => {
                  const preview = previewByRow.get(r.row_number);
                  return (
                    <tr key={i}>
                      <td>{r.row_number}</td>
                      <td><StatusBadge postStatus={preview?.postStatus} /></td>
                      <td>{r.status}</td>
                      <td style="font-family:monospace;font-size:12px">{r.post_id || '-'}</td>
                      <td>{r.error_message || '-'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Link href="/" class="btn">Lihat Antrian</Link>
        </div>
      )}
    </Layout>
  );
}
