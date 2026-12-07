import { MAX_BULK_CSV_ROWS, MESSAGES_ID } from '@postinger/shared';

export const BULK_CSV_MAX_FILE_BYTES = 256 * 1024;

export const BULK_IMPORT_GUIDANCE = `Unggah CSV untuk menjadwalkan atau menyiapkan banyak posting sekaligus. Maks. ${MAX_BULK_CSV_ROWS} baris, 256 KB. Pisahkan beberapa file/tautan carousel dengan ";" atau "|" di media_filename / media_urls.`;

export type BulkPostStatus = 'draft' | 'pending_approval' | 'scheduled';

export const BULK_POST_STATUS_BADGE: Record<
  BulkPostStatus,
  { label: string; tone: 'muted' | 'warn' | 'ok' }
> = {
  draft: { label: 'Draf', tone: 'muted' },
  pending_approval: { label: 'Menunggu Persetujuan', tone: 'warn' },
  scheduled: { label: 'Terjadwal', tone: 'ok' },
};

export interface BulkCsvPreviewRow {
  rowNumber: number;
  caption: string;
  scheduledAt: string;
  targetAccounts: string;
  postStatus: BulkPostStatus | null;
  clientErrors: string[];
}

function parseCsvRows(text: string): string[][] {
  const input = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rows: string[][] = [];
  let field = '';
  let row: string[] = [];
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const next = input[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
        continue;
      }
      if (ch === '"') {
        inQuotes = false;
        continue;
      }
      field += ch;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      continue;
    }
    if (ch === ',') {
      row.push(field);
      field = '';
      continue;
    }
    if (ch === '\n') {
      row.push(field);
      field = '';
      if (!(row.length === 1 && row[0].trim() === '')) {
        rows.push(row);
      }
      row = [];
      continue;
    }
    field += ch;
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (!(row.length === 1 && row[0].trim() === '')) {
      rows.push(row);
    }
  }

  return rows;
}

/**
 * Counts non-empty CSV data rows, treating the first non-empty row as the header.
 * Handles quoted fields with embedded newlines and escaped quotes.
 */
export function countCsvDataRows(text: string): number {
  return Math.max(0, parseCsvRows(text).length - 1);
}

export function resolveBulkRowStatus(
  rawStatus: string | undefined,
  rawScheduledAt: string | undefined
): { status: BulkPostStatus | null; error: string | null } {
  const normalized = (rawStatus ?? '').trim().toLowerCase();
  if (normalized) {
    if (
      normalized === 'draft' ||
      normalized === 'pending_approval' ||
      normalized === 'scheduled'
    ) {
      return { status: normalized, error: null };
    }
    return {
      status: null,
      error: 'Status tidak valid. Gunakan draft, pending_approval, atau scheduled.',
    };
  }
  return {
    status: (rawScheduledAt ?? '').trim() ? 'scheduled' : 'draft',
    error: null,
  };
}

export function parseBulkCsvPreview(text: string): BulkCsvPreviewRow[] {
  const rows = parseCsvRows(text);
  if (rows.length <= 1) return [];

  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const dataRows = rows.slice(1, MAX_BULK_CSV_ROWS + 1);

  return dataRows.map((cells, idx) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, colIdx) => {
      obj[h] = (cells[colIdx] ?? '').trim();
    });

    const caption = obj.caption ?? '';
    const scheduledAt = obj.scheduled_at ?? '';
    const targetAccounts = obj.target_accounts ?? '';
    const mediaFilename = obj.media_filename ?? '';
    const mediaUrls = obj.media_urls ?? '';

    const statusRes = resolveBulkRowStatus(obj.status, scheduledAt);
    const clientErrors: string[] = [];
    if (statusRes.error) clientErrors.push(statusRes.error);

    if (statusRes.status === 'draft') {
      if (!caption && !mediaFilename && !mediaUrls) {
        clientErrors.push(MESSAGES_ID.DRAFT_EMPTY);
      }
    } else if (statusRes.status === 'pending_approval') {
      if (!caption) clientErrors.push(MESSAGES_ID.CAPTION_REQUIRED);
      if (!targetAccounts) clientErrors.push('Pilih minimal satu akun tujuan.');
    } else if (statusRes.status === 'scheduled') {
      if (!caption) clientErrors.push(MESSAGES_ID.CAPTION_REQUIRED);
      if (!scheduledAt) clientErrors.push('scheduled_at wajib diisi.');
      if (!targetAccounts) clientErrors.push('Pilih minimal satu akun tujuan.');
    }

    return {
      rowNumber: idx + 2,
      caption,
      scheduledAt,
      targetAccounts,
      postStatus: statusRes.status,
      clientErrors,
    };
  });
}

export function validateBulkCsvText(text: string): {
  ok: boolean;
  dataRowCount: number;
  error: string | null;
} {
  const dataRowCount = countCsvDataRows(text);
  if (dataRowCount > MAX_BULK_CSV_ROWS) {
    return {
      ok: false,
      dataRowCount,
      error: `Maksimal ${MAX_BULK_CSV_ROWS} baris data per impor (file ini memiliki ${dataRowCount} baris data).`,
    };
  }
  return { ok: true, dataRowCount, error: null };
}

export function canSubmitDryRun(csv: string, loading: boolean): boolean {
  return !loading && Boolean(csv.trim()) && validateBulkCsvText(csv).ok;
}
