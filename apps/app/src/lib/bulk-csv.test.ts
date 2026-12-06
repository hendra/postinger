import { describe, expect, it } from 'bun:test';
import { MAX_BULK_CSV_ROWS } from '@postinger/shared';
import {
  BULK_CSV_MAX_FILE_BYTES,
  BULK_IMPORT_GUIDANCE,
  canSubmitDryRun,
  countCsvDataRows,
  validateBulkCsvText,
} from './bulk-csv';

function makeCsv(dataRows: number): string {
  const header = 'caption,scheduled_at,timezone,target_accounts,media_filename,youtube_title,youtube_privacy,tiktok_privacy';
  const rows = Array.from({ length: dataRows }, (_, i) =>
    `"Promo ke-${i + 1}","2030-01-01T09:00:00","Asia/Jakarta","facebook:Halaman Ku","","","",""`
  );
  return [header, ...rows].join('\n');
}

describe('bulk CSV client validation', () => {
  it('uses MAX_BULK_CSV_ROWS in displayed guidance and preserves 256 KB file limit', () => {
    expect(BULK_IMPORT_GUIDANCE).toContain(`Maks. ${MAX_BULK_CSV_ROWS} baris`);
    expect(BULK_IMPORT_GUIDANCE).not.toContain('50');
    expect(BULK_CSV_MAX_FILE_BYTES).toBe(256 * 1024);
  });

  it('treats the first CSV row as header and counts data rows accurately', () => {
    expect(countCsvDataRows('')).toBe(0);
    expect(countCsvDataRows(makeCsv(0))).toBe(0);
    expect(countCsvDataRows(makeCsv(MAX_BULK_CSV_ROWS) + '\n\n')).toBe(MAX_BULK_CSV_ROWS);
    expect(countCsvDataRows(makeCsv(MAX_BULK_CSV_ROWS + 1))).toBe(MAX_BULK_CSV_ROWS + 1);
  });

  it('does not overcount newlines inside quoted fields', () => {
    const csv = 'caption,scheduled_at\n"Baris 1\nBaris 2\nBaris 3","2030-01-01T09:00:00"\n';
    expect(countCsvDataRows(csv)).toBe(1);
  });

  it('accepts exactly MAX_BULK_CSV_ROWS data rows and rejects MAX_BULK_CSV_ROWS + 1', () => {
    const ok = validateBulkCsvText(makeCsv(MAX_BULK_CSV_ROWS));
    expect(ok.ok).toBe(true);
    expect(ok.dataRowCount).toBe(MAX_BULK_CSV_ROWS);
    expect(ok.error).toBeNull();

    const over = validateBulkCsvText(makeCsv(MAX_BULK_CSV_ROWS + 1));
    expect(over.ok).toBe(false);
    expect(over.dataRowCount).toBe(MAX_BULK_CSV_ROWS + 1);
    expect(over.error).toContain(String(MAX_BULK_CSV_ROWS));
  });

  it('prevents submitting dry-run for an oversized CSV', () => {
    expect(canSubmitDryRun(makeCsv(MAX_BULK_CSV_ROWS), false)).toBe(true);
    expect(canSubmitDryRun(makeCsv(MAX_BULK_CSV_ROWS + 1), false)).toBe(false);
    expect(canSubmitDryRun(makeCsv(MAX_BULK_CSV_ROWS), true)).toBe(false);
    expect(canSubmitDryRun('', false)).toBe(false);
  });
});
