import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@jadwaloka/db';
import * as tigrisModule from '../lib/tigris';
import { MAX_BULK_CSV_ROWS, MESSAGES_ID } from '@jadwaloka/shared';
import { app } from '../index';
import { TEST_ENV, USER_ID, createBuilder } from '../test/helpers';

const mockGetUser = mock();
const mockFrom = mock();
const auth = { Authorization: 'Bearer jwt', 'Content-Type': 'application/json' };
const ACC = '22222222-2222-4222-8222-222222222222';

const CSV_OK = `caption,scheduled_at,timezone,target_accounts,media_filename,youtube_title,youtube_privacy,tiktok_privacy,tiktok_music_consent
"Promo pagi","2030-01-01T09:00:00","Asia/Jakarta","facebook:Halaman Ku","","","","",""`;

const CSV_BAD_HEADER = `caption,scheduled_at,timezone,target_accounts
"Promo","","Asia/Jakarta","facebook:Halaman Ku"`;

function makeCsv(rowCount: number): string {
  const header = 'caption,scheduled_at,timezone,target_accounts,media_filename,youtube_title,youtube_privacy,tiktok_privacy,tiktok_music_consent';
  const rows = Array.from({ length: rowCount }, (_, i) =>
    `"Promo ke-${i + 1}","2030-01-01T09:00:00","Asia/Jakarta","facebook:Halaman Ku","","","","",""`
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
    expect(text).toContain('status');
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

  it('dry-run rejects TikTok row without affirmative music consent', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'social_accounts') return createBuilder({ data: [{ id: ACC, platform: 'tiktok', platform_account_id: 'tt1', account_name: 'TikTok Ku', status: 'connected' }], error: null });
      if (table === 'media_assets') return createBuilder({ data: [{ id: '33333333-3333-4333-8333-333333333333', object_key: 'u/vid.mp4', content_type: 'video/mp4', size_bytes: 100, status: 'pending' }], error: null });
      return createBuilder({ data: null, error: null });
    });
    const csv = `caption,scheduled_at,timezone,target_accounts,media_filename,youtube_title,youtube_privacy,tiktok_privacy,tiktok_music_consent\n"Promo","2030-01-01T09:00:00","Asia/Jakarta","tiktok:TikTok Ku","vid.mp4","","","SELF_ONLY",""`;
    const res = await app.request('http://localhost/v1/bulk/dry-run', { method: 'POST', headers: auth, body: JSON.stringify({ csv, fileName: 't.csv' }) }, TEST_ENV);
    const body = await res.json() as any;
    expect(body.summary.invalid).toBe(1);
    expect(body.rows[0].errors.join(' ')).toContain('musik TikTok');
  });

  it('validates TikTok music consent in dry-run and does not block import due to platform availability', async () => {
    const cryptoMod = await import('../lib/crypto');
    spyOn(cryptoMod, 'decryptToken').mockImplementation((async () => 'access-token') as any);
    const tigrisModule = await import('../lib/tigris');
    spyOn(tigrisModule, 'headTigrisObject').mockResolvedValue({ exists: true, contentLength: 100, contentType: 'video/mp4' } as any);
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      if (String(url).includes('creator_info/query')) {
        return new Response(JSON.stringify({ error: { code: 'ok' }, data: { privacy_level_options: ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'], comment_disabled: false, duet_disabled: false, stitch_disabled: false, max_video_post_duration_sec: 600 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return originalFetch(url as any);
    }) as any;
    let bulkImportsCall = 0;
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'social_accounts') return createBuilder({ data: [{ id: ACC, platform: 'tiktok', platform_account_id: 'tt1', account_name: 'TikTok Ku', status: 'connected', encrypted_access_token: 'enc' }], error: null });
      if (table === 'media_assets') return createBuilder({ data: [{ id: '33333333-3333-4333-8333-333333333333', object_key: 'uploads/u/vid.mp4', content_type: 'video/mp4', size_bytes: 100, status: 'pending' }], error: null });
      if (table === 'posts') return createBuilder({ data: { id: 'post-1' }, error: null });
      if (table === 'post_targets') return createBuilder({ data: null, error: null });
      if (table === 'bulk_imports') {
        bulkImportsCall++;
        if (bulkImportsCall === 1) return createBuilder({ data: null, error: null });
        if (bulkImportsCall === 2) return createBuilder({ data: { id: 'imp-tt' }, error: null });
        return createBuilder({ data: { id: 'imp-tt', status: 'failed', total_rows: 1, created_count: 0, failed_count: 1, duplicate_count: 0, error_summary: '1 baris gagal/ditolak.' }, error: null });
      }
      if (table === 'bulk_import_rows') return createBuilder({ data: [], error: null });
      return createBuilder({ data: null, error: null });
    });

    const csv = `caption,scheduled_at,timezone,target_accounts,media_filename,youtube_title,youtube_privacy,tiktok_privacy,tiktok_music_consent\n"Promo","2030-01-01T09:00:00","Asia/Jakarta","tiktok:TikTok Ku","vid.mp4","","","SELF_ONLY","yes"`;

    try {
      const dry = await app.request('http://localhost/v1/bulk/dry-run', { method: 'POST', headers: auth, body: JSON.stringify({ csv, fileName: 't.csv' }) }, TEST_ENV);
      const dryBody = await dry.json() as any;
      expect(dryBody.ok).toBe(true);
      expect(dryBody.summary.valid).toBe(1);
      expect(dryBody.rows[0].errors).toEqual([]);

      const imp = await app.request('http://localhost/v1/bulk/import', { method: 'POST', headers: auth, body: JSON.stringify({ csv, fileName: 't.csv', idempotencyKey: 'idem-tiktok-enabled-1' }) }, TEST_ENV);
      expect(imp.status).toBe(200);
      const impBody = await imp.json() as any;
      expect(impBody.rows[0].error_message ?? '').not.toContain(MESSAGES_ID.PLATFORM_UNAVAILABLE);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('rejects Instagram non-JPEG image in bulk dry-run', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'social_accounts') return createBuilder({ data: [{ id: ACC, platform: 'instagram', platform_account_id: 'ig1', account_name: 'IG Ku', status: 'connected' }], error: null });
      if (table === 'media_assets') return createBuilder({ data: [{ id: '33333333-3333-4333-8333-333333333333', object_key: 'uploads/u/pic.png', content_type: 'image/png', size_bytes: 1024, status: 'pending' }], error: null });
      return createBuilder({ data: null, error: null });
    });

    const csv = `caption,scheduled_at,timezone,target_accounts,media_filename,youtube_title,youtube_privacy,tiktok_privacy,tiktok_music_consent\n"Promo","2030-01-01T09:00:00","Asia/Jakarta","instagram:IG Ku","pic.png","","","",""`;
    const dry = await app.request('http://localhost/v1/bulk/dry-run', { method: 'POST', headers: auth, body: JSON.stringify({ csv, fileName: 't.csv' }) }, TEST_ENV);
    expect(dry.status).toBe(200);
    const body = await dry.json() as any;
    expect(body.summary.invalid).toBe(1);
    expect(body.rows[0].errors).toContain(MESSAGES_ID.INSTAGRAM_IMAGE_JPEG_ONLY);
  });

  it('supports multi-media carousel in media_filename and rejects >5 items for Pinterest', async () => {
    const accounts = [
      { id: ACC, platform: 'instagram', platform_account_id: 'ig1', account_name: 'IG Ku', status: 'connected' },
      { id: '22222222-2222-4222-8222-222222222223', platform: 'pinterest', platform_account_id: 'pin1', account_name: 'Pin Ku', status: 'connected' },
    ];
    const media = Array.from({ length: 6 }, (_, i) => ({
      id: `33333333-3333-4333-8333-33333333333${i}`,
      object_key: `uploads/u/slide${i + 1}.jpg`,
      content_type: 'image/jpeg',
      size_bytes: 1000,
      status: 'pending',
    }));
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'social_accounts') return createBuilder({ data: accounts, error: null });
      if (table === 'media_assets') return createBuilder({ data: media, error: null });
      return createBuilder({ data: null, error: null });
    });

    const csvIgOk = `caption,scheduled_at,timezone,target_accounts,media_filename,youtube_title,youtube_privacy,tiktok_privacy,tiktok_music_consent\n"Carousel IG","2030-01-01T09:00:00","Asia/Jakarta","instagram:IG Ku","slide1.jpg;slide2.jpg","","","",""`;
    const dryOk = await app.request('http://localhost/v1/bulk/dry-run', { method: 'POST', headers: auth, body: JSON.stringify({ csv: csvIgOk, fileName: 't.csv' }) }, TEST_ENV);
    expect(dryOk.status).toBe(200);
    expect(((await dryOk.json()) as any).summary.valid).toBe(1);

    const csvPinTooMany = [
      `caption,scheduled_at,timezone,target_accounts,media_filename,media_urls,youtube_title,youtube_privacy,tiktok_privacy,tiktok_music_consent`,
      `"Carousel Pin","2030-01-01T09:00:00","Asia/Jakarta","pinterest:Pin Ku","slide1.jpg;slide2.jpg;slide3.jpg;slide4.jpg;slide5.jpg;slide6.jpg","","","","",""`,
      `"URL Carousel","2030-01-01T09:00:00","Asia/Jakarta","instagram:IG Ku","","https://cdn.example.com/1.jpg;https://localhost/2.jpg","","","",""`,
    ].join('\n');
    const dryBad = await app.request('http://localhost/v1/bulk/dry-run', { method: 'POST', headers: auth, body: JSON.stringify({ csv: csvPinTooMany, fileName: 't.csv' }) }, TEST_ENV);
    expect(dryBad.status).toBe(200);
    const badBody = await dryBad.json() as any;
    expect(badBody.summary.invalid).toBe(2);
    expect(badBody.rows[0].errors).toContain(MESSAGES_ID.PINTEREST_CAROUSEL_MAX_ITEMS);
    expect(badBody.rows[1].errors.some((e: string) => e.includes(MESSAGES_ID.INVALID_MEDIA_URL))).toBe(true);
  });

  it('dry-run and import support status=draft with blank scheduled_at and empty target_accounts', async () => {
    const testUserId = '11111111-1111-4111-8111-111111111112';
    mockGetUser.mockResolvedValue({ data: { user: { id: testUserId, email: 'u2@test.id' } }, error: null });
    const insertedPosts: any[] = [];
    const insertedTargets: any[] = [];
    let bulkImportsCall = 0;
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: testUserId, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'social_accounts') return createBuilder({ data: [{ id: ACC, platform: 'facebook', platform_account_id: 'p1', account_name: 'Halaman Ku', status: 'connected' }], error: null });
      if (table === 'media_assets') return createBuilder({ data: [], error: null });
      if (table === 'posts') {
        const b = createBuilder({ data: { id: 'post-draft-1', status: 'draft', scheduled_at: null }, error: null });
        (b as any).insert = mock((payload: any) => {
          insertedPosts.push(payload);
          return b;
        });
        return b;
      }
      if (table === 'post_targets') {
        const b = createBuilder({ data: [], error: null });
        (b as any).insert = mock((payload: any) => {
          insertedTargets.push(payload);
          return b;
        });
        return b;
      }
      if (table === 'bulk_imports') {
        bulkImportsCall++;
        if (bulkImportsCall === 1) return createBuilder({ data: null, error: null });
        if (bulkImportsCall === 2) return createBuilder({ data: { id: 'imp-draft' }, error: null });
        return createBuilder({ data: { id: 'imp-draft', status: 'completed', total_rows: 1, created_count: 1, failed_count: 0, duplicate_count: 0, error_summary: null }, error: null });
      }
      if (table === 'bulk_import_rows') return createBuilder({ data: [], error: null });
      return createBuilder({ data: null, error: null });
    });

    const csv = `caption,scheduled_at,timezone,target_accounts,media_filename,youtube_title,youtube_privacy,tiktok_privacy,tiktok_music_consent,status\n"Ide draf baru","","","","","","","","","draft"`;
    const dry = await app.request('http://localhost/v1/bulk/dry-run', { method: 'POST', headers: auth, body: JSON.stringify({ csv, fileName: 'draft.csv' }) }, TEST_ENV);
    expect(dry.status).toBe(200);
    const dryBody = await dry.json() as any;
    expect(dryBody.ok).toBe(true);
    expect(dryBody.summary.valid).toBe(1);
    expect(dryBody.rows[0].status).toBe('valid');
    expect(dryBody.rows[0].postStatus).toBe('draft');

    const imp = await app.request('http://localhost/v1/bulk/import', { method: 'POST', headers: auth, body: JSON.stringify({ csv, fileName: 'draft.csv', idempotencyKey: 'idem-draft-1' }) }, TEST_ENV);
    expect(imp.status).toBe(200);
    const impBody = await imp.json() as any;
    expect(impBody.import.created_count).toBe(1);
    expect(impBody.rows[0].status).toBe('created');
    expect(insertedPosts).toHaveLength(1);
    expect(insertedPosts[0].status).toBe('draft');
    expect(insertedPosts[0].scheduled_at).toBeNull();
    expect(insertedTargets).toHaveLength(0);
  });

  it('defaults omitted status column to draft when scheduled_at is blank and allows partial YouTube draft options', async () => {
    const testUserId = '11111111-1111-4111-8111-111111111113';
    mockGetUser.mockResolvedValue({ data: { user: { id: testUserId, email: 'u3@test.id' } }, error: null });
    const insertedPosts: any[] = [];
    let bulkImportsCall = 0;
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: testUserId, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'social_accounts') return createBuilder({ data: [{ id: ACC, platform: 'youtube', platform_account_id: 'yt1', account_name: 'Channel Ku', status: 'connected' }], error: null });
      if (table === 'media_assets') return createBuilder({ data: [], error: null });
      if (table === 'posts') {
        const b = createBuilder({ data: { id: 'post-draft-2', status: 'draft', scheduled_at: null }, error: null });
        (b as any).insert = mock((payload: any) => {
          insertedPosts.push(payload);
          return b;
        });
        return b;
      }
      if (table === 'post_targets') return createBuilder({ data: [], error: null });
      if (table === 'bulk_imports') {
        bulkImportsCall++;
        if (bulkImportsCall === 1) return createBuilder({ data: null, error: null });
        if (bulkImportsCall === 2) return createBuilder({ data: { id: 'imp-draft-2' }, error: null });
        return createBuilder({ data: { id: 'imp-draft-2', status: 'completed', total_rows: 1, created_count: 1, failed_count: 0, duplicate_count: 0, error_summary: null }, error: null });
      }
      if (table === 'bulk_import_rows') return createBuilder({ data: [], error: null });
      return createBuilder({ data: null, error: null });
    });

    const csv = `caption,scheduled_at,timezone,target_accounts,media_filename,youtube_title,youtube_privacy,tiktok_privacy,tiktok_music_consent\n"Draf YT tanpa judul","","","youtube:Channel Ku","","","","",""`;
    const dry = await app.request('http://localhost/v1/bulk/dry-run', { method: 'POST', headers: auth, body: JSON.stringify({ csv, fileName: 'yt-draft.csv' }) }, TEST_ENV);
    expect(dry.status).toBe(200);
    const dryBody = await dry.json() as any;
    expect(dryBody.ok).toBe(true);
    expect(dryBody.rows[0].postStatus).toBe('draft');

    const imp = await app.request('http://localhost/v1/bulk/import', { method: 'POST', headers: auth, body: JSON.stringify({ csv, fileName: 'yt-draft.csv', idempotencyKey: 'idem-yt-draft-1' }) }, TEST_ENV);
    expect(imp.status).toBe(200);
    expect(insertedPosts[0].status).toBe('draft');
  });

  it('blocks member from importing status=scheduled with 403 and dry-run error, while allowing draft and pending_approval', async () => {
    const memberUserId = '11111111-1111-4111-8111-111111111114';
    mockGetUser.mockResolvedValue({ data: { user: { id: memberUserId, email: 'm@test.id' } }, error: null });
    const postUpdates: any[] = [];
    let bulkImportsCall = 0;
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: memberUserId, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'member', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Team', is_personal: false, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Team', is_personal: false }, error: null });
      if (table === 'social_accounts') return createBuilder({ data: [{ id: ACC, platform: 'facebook', platform_account_id: 'p1', account_name: 'Halaman Ku', status: 'connected' }], error: null });
      if (table === 'media_assets') return createBuilder({ data: [], error: null });
      if (table === 'posts') {
        const b = createBuilder({
          data: {
            id: 'post-member-1',
            user_id: memberUserId,
            status: 'draft',
            caption: 'Konten tim',
            scheduled_at: '2030-01-01T02:00:00.000Z',
            media_asset_ids: [],
            platform_options: {},
          },
          error: null,
        });
        (b as any).update = mock((payload: any) => {
          postUpdates.push(payload);
          return createBuilder({ data: { id: 'post-member-1', ...payload }, error: null });
        });
        return b;
      }
      if (table === 'post_targets') {
        return createBuilder({
          data: [{ id: 't-1', post_id: 'post-member-1', social_account_id: ACC, platform: 'facebook', platform_options: {} }],
          error: null,
        });
      }
      if (table === 'bulk_imports') {
        bulkImportsCall++;
        if (bulkImportsCall === 1) return createBuilder({ data: null, error: null });
        if (bulkImportsCall === 2) return createBuilder({ data: { id: 'imp-member' }, error: null });
        return createBuilder({ data: { id: 'imp-member', status: 'completed', total_rows: 2, created_count: 2, failed_count: 0, duplicate_count: 0, error_summary: null }, error: null });
      }
      if (table === 'bulk_import_rows') return createBuilder({ data: [], error: null });
      return createBuilder({ data: null, error: null });
    });

    const csvScheduled = `caption,scheduled_at,timezone,target_accounts,media_filename,youtube_title,youtube_privacy,tiktok_privacy,tiktok_music_consent,status\n"Promo","2030-01-01T09:00:00","Asia/Jakarta","facebook:Halaman Ku","","","","","","scheduled"`;
    const dryScheduled = await app.request('http://localhost/v1/bulk/dry-run', { method: 'POST', headers: auth, body: JSON.stringify({ csv: csvScheduled, fileName: 'sched.csv' }) }, TEST_ENV);
    expect(dryScheduled.status).toBe(200);
    const drySchedBody = await dryScheduled.json() as any;
    expect(drySchedBody.ok).toBe(false);
    expect(drySchedBody.rows[0].status).toBe('invalid');
    expect(drySchedBody.rows[0].errors).toContain(MESSAGES_ID.APPROVAL_REQUIRED);

    const impScheduled = await app.request('http://localhost/v1/bulk/import', { method: 'POST', headers: auth, body: JSON.stringify({ csv: csvScheduled, fileName: 'sched.csv', idempotencyKey: 'idem-member-sched-1' }) }, TEST_ENV);
    expect(impScheduled.status).toBe(403);
    const impSchedBody = await impScheduled.json() as any;
    expect(impSchedBody.error).toBe(MESSAGES_ID.APPROVAL_REQUIRED);

    const csvAllowed = [
      `caption,scheduled_at,timezone,target_accounts,media_filename,youtube_title,youtube_privacy,tiktok_privacy,tiktok_music_consent,status`,
      `"Draf member","","","","","","","","","draft"`,
      `"Ajukan approval","2030-01-01T09:00:00","Asia/Jakarta","facebook:Halaman Ku","","","","","","pending_approval"`,
    ].join('\n');
    const dryAllowed = await app.request('http://localhost/v1/bulk/dry-run', { method: 'POST', headers: auth, body: JSON.stringify({ csv: csvAllowed, fileName: 'member-ok.csv' }) }, TEST_ENV);
    expect(dryAllowed.status).toBe(200);
    const dryAllowedBody = await dryAllowed.json() as any;
    expect(dryAllowedBody.ok).toBe(true);
    expect(dryAllowedBody.rows[0].postStatus).toBe('draft');
    expect(dryAllowedBody.rows[1].postStatus).toBe('pending_approval');

    const impAllowed = await app.request('http://localhost/v1/bulk/import', { method: 'POST', headers: auth, body: JSON.stringify({ csv: csvAllowed, fileName: 'member-ok.csv', idempotencyKey: 'idem-member-ok-1' }) }, TEST_ENV);
    expect(impAllowed.status).toBe(200);
    const impAllowedBody = await impAllowed.json() as any;
    expect(impAllowedBody.import.created_count).toBe(2);
    expect(impAllowedBody.rows[0].status).toBe('created');
    expect(impAllowedBody.rows[1].status).toBe('created');
    expect(postUpdates.some((u) => u.status === 'pending_approval' && u.submitted_by === memberUserId)).toBe(true);
  });

  it('dry-run rejects invalid status column value and incomplete pending_approval row', async () => {
    const testUserId = '11111111-1111-4111-8111-111111111115';
    mockGetUser.mockResolvedValue({ data: { user: { id: testUserId, email: 'u5@test.id' } }, error: null });
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: testUserId, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'social_accounts') return createBuilder({ data: [{ id: ACC, platform: 'facebook', platform_account_id: 'p1', account_name: 'Halaman Ku', status: 'connected' }], error: null });
      if (table === 'media_assets') return createBuilder({ data: [], error: null });
      return createBuilder({ data: null, error: null });
    });
    const csv = [
      `caption,scheduled_at,timezone,target_accounts,media_filename,youtube_title,youtube_privacy,tiktok_privacy,tiktok_music_consent,status`,
      `"Invalid status","2030-01-01T09:00:00","Asia/Jakarta","facebook:Halaman Ku","","","","","","published"`,
      `"Pending tanpa target","","","","","","","","","pending_approval"`,
    ].join('\n');
    const dry = await app.request('http://localhost/v1/bulk/dry-run', { method: 'POST', headers: auth, body: JSON.stringify({ csv, fileName: 'bad-status.csv' }) }, TEST_ENV);
    expect(dry.status).toBe(200);
    const body = await dry.json() as any;
    expect(body.ok).toBe(false);
    expect(body.summary.invalid).toBe(2);
    expect(body.rows[0].postStatus).toBeNull();
    expect(body.rows[1].postStatus).toBe('pending_approval');
  });
});
