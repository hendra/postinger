import { MAX_BULK_CSV_ROWS } from '@postinger/shared';

export const BULK_CSV_MAX_FILE_BYTES = 256 * 1024;

export const BULK_IMPORT_GUIDANCE = `Unggah CSV untuk menjadwalkan banyak posting sekaligus. Maks. ${MAX_BULK_CSV_ROWS} baris, 256 KB. Pisahkan beberapa file/tautan carousel dengan ";" atau "|" di media_filename / media_urls.`;

/**
 * Counts non-empty CSV data rows, treating the first non-empty row as the header.
 * Handles quoted fields with embedded newlines and escaped quotes.
 */
export function countCsvDataRows(text: string): number {
  const input = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  let totalRows = 0;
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
        totalRows++;
      }
      row = [];
      continue;
    }
    field += ch;
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (!(row.length === 1 && row[0].trim() === '')) {
      totalRows++;
    }
  }

  return Math.max(0, totalRows - 1);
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
