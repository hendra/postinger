import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@postinger/db';
import * as tigrisModule from '../lib/tigris';
import { MAX_BULK_CSV_ROWS } from '@postinger/shared';
import { app } from '../index';
import { TEST_ENV, USER_ID, createBuilder } from '../test/helpers';

const mockGetUser = mock();
const mockFrom = mock();
const auth = { Authorization: 'Bearer jwt', 'Content-Type': 'application/json' };
const ACC = '22222222-2222-4222-8222-222222222222';

const CSV_OK = `caption,scheduled_at,timezone,target_accounts,media_filename,youtube_title,youtube_privacy,tiktok_privacy
"Promo pagi","2030-01-01T09:00:00","Asia/Jakarta","facebook:Halaman Ku","","","",""`;

const CSV_BAD_HEADER = `caption,scheduled_at,timezone,target_accounts
"Promo","","Asia/Jakarta","facebook:Halaman Ku"`;

function makeCsv(rowCount: number): string {
  const header = 'caption,scheduled_at,timezone,target_accounts,media_filename,youtube_title,youtube_privacy,tiktok_privacy';
  const rows = Array.from({ length: rowCount }, (_, i) =>
    `"Promo ke-${i + 1}","2030-01-01T09:00:00","Asia/Jakarta","facebook:Halaman Ku","","","",""`
  );
  return [header, ...rows].join('\n');
}

describe('bulk import', () => {
  beforeEach(() => {
    mockGetUser.mockReset();
    mockFrom.mockReset();
    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation((() => ({ auth: { getUser: mockGetUser }, from: mockFrom })) as any);
    spyOn(dbModule, 'createSupabaseUser').mockImplementation((() => ({ from: mockFrom })) as any);
    spyOn(tigrisModule, 'headTigrisObject').mockImplementation(async () => true);
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID, email: 'u@test.id' } }, error: null });
  });

  afterEach(() => {
    mock.restore();
  });

  function mockBase() {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'social_accounts') return createBuilder({ data: [{ id: ACC, platform: 'facebook', platform_account_id: 'p1', account_name: 'Halaman Ku', status: 'connected' }], error: null });
      if (table === 'media_assets') return createBuilder({ data: [], error: null });
      if (table === 'posts') return createBuilder({ data: null, error: null, count: 0 });
      if (table === 'bulk_imports') return createBuilder({ data: null, error: null });
      if (table === 'bulk_import_rows') return createBuilder({ data: [], error: null });
      return createBuilder({ data: null, error: null });
    });
  }

  it('returns template CSV', async () => {
    mockBase();
    const res = await app.request('http://localhost/v1/bulk/template', { headers: auth }, TEST_ENV);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain('caption,scheduled_at');
    expect(text).toContain('target_accounts');
  });

  it('dry-run rejects bad headers', async () => {
    mockBase();
    const res = await app.request('http://localhost/v1/bulk/dry-run', { method: 'POST', headers: { ...auth }, body: JSON.stringify({ csv: CSV_BAD_HEADER, fileName: 'x.csv' }) }, TEST_ENV);
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.ok).toBe(false);
    expect(body.errors.join(' ')).toContain('Header CSV');
  });

  it('dry-run validates rows and reports valid row', async () => {
    mockBase();
    const res = await app.request('http://localhost/v1/bulk/dry-run', { method: 'POST', headers: auth, body: JSON.stringify({ csv: CSV_OK, fileName: 'x.csv' }) }, TEST_ENV);
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.summary.total).toBe(1);
    expect(body.summary.valid).toBe(1);
    expect(body.rows[0].status).toBe('valid');
  });

  it('dry-run reports unknown target account', async () => {
    mockBase();
    const bad = CSV_OK.replace('facebook:Halaman Ku', 'instagram:tidakada');
    const res = await app.request('http://localhost/v1/bulk/dry-run', { method: 'POST', headers: auth, body: JSON.stringify({ csv: bad, fileName: 'x.csv' }) }, TEST_ENV);
    const body = await res.json() as any;
    expect(body.summary.invalid).toBe(1);
    expect(body.rows[0].errors.join(' ')).toContain('tidak ditemukan');
  });

  it('dry-run accepts exactly 20 data rows (MAX_BULK_CSV_ROWS)', async () => {
    mockBase();
    const res = await app.request(
      'http://localhost/v1/bulk/dry-run',
      { method: 'POST', headers: auth, body: JSON.stringify({ csv: makeCsv(MAX_BULK_CSV_ROWS), fileName: '20.csv' }) },
      TEST_ENV
    );
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.ok).toBe(true);
    expect(body.errors).toEqual([]);
    expect(body.summary.total).toBe(MAX_BULK_CSV_ROWS);
    expect(body.summary.valid).toBe(MAX_BULK_CSV_ROWS);
    expect(body.summary.maxRows).toBe(MAX_BULK_CSV_ROWS);
  });

  it('dry-run rejects 21 data rows with row-limit error', async () => {
    mockBase();
    const res = await app.request(
      'http://localhost/v1/bulk/dry-run',
      { method: 'POST', headers: auth, body: JSON.stringify({ csv: makeCsv(MAX_BULK_CSV_ROWS + 1), fileName: '21.csv' }) },
      TEST_ENV
    );
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.ok).toBe(false);
    expect(body.errors).toContain(`Maksimal ${MAX_BULK_CSV_ROWS} baris per impor.`);
    expect(body.rows).toEqual([]);
  });

  it('import rejects 21 data rows with 400 row-limit error', async () => {
    mockBase();
    const res = await app.request(
      'http://localhost/v1/bulk/import',
      {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ csv: makeCsv(MAX_BULK_CSV_ROWS + 1), fileName: '21.csv', idempotencyKey: 'idem-key-21-rows' }),
      },
      TEST_ENV
    );
    expect(res.status).toBe(400);
    const body = await res.json() as any;
    expect(body.error).toBe(`Maksimal ${MAX_BULK_CSV_ROWS} baris per impor.`);
  });

  it('import accepts exactly 20 data rows (MAX_BULK_CSV_ROWS)', async () => {
    let bulkImportsCall = 0;
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'social_accounts') return createBuilder({ data: [{ id: ACC, platform: 'facebook', platform_account_id: 'p1', account_name: 'Halaman Ku', status: 'connected' }], error: null });
      if (table === 'media_assets') return createBuilder({ data: [], error: null });
      if (table === 'posts') return createBuilder({ data: { id: 'post-1' }, error: null });
      if (table === 'post_targets') return createBuilder({ data: null, error: null });
      if (table === 'bulk_imports') {
        bulkImportsCall++;
        if (bulkImportsCall === 1) return createBuilder({ data: null, error: null });
        if (bulkImportsCall === 2) return createBuilder({ data: { id: 'imp-20' }, error: null });
        return createBuilder({
          data: { id: 'imp-20', status: 'completed', total_rows: MAX_BULK_CSV_ROWS, created_count: MAX_BULK_CSV_ROWS, failed_count: 0, duplicate_count: 0, error_summary: null },
          error: null,
        });
      }
      if (table === 'bulk_import_rows') return createBuilder({ data: [], error: null });
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request(
      'http://localhost/v1/bulk/import',
      {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ csv: makeCsv(MAX_BULK_CSV_ROWS), fileName: '20.csv', idempotencyKey: 'idem-key-20-rows' }),
      },
      TEST_ENV
    );
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.duplicateImport).toBe(false);
    expect(body.import.total_rows).toBe(MAX_BULK_CSV_ROWS);
    expect(body.import.created_count).toBe(MAX_BULK_CSV_ROWS);
    expect(body.rows).toHaveLength(MAX_BULK_CSV_ROWS);
  });
});
