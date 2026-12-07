import { Hono } from 'hono';
import { z } from 'zod';
import {
  CAPTION_MAX_LENGTH,
  CreatePostSchema,
  FREE_TIER_QUOTAS,
  MAX_BULK_CSV_ROWS,
  MAX_CAROUSEL_ITEMS,
  MESSAGES_ID,
  PHASE1_PLATFORMS,
  PLATFORM_RULES,
  UploadFromUrlSchema,
  mediaRequirementError,
  validateMediaMetadataList,
  validatePlatformOptionsForPost,
  type Phase1Platform,
} from '@postinger/shared';
import { authMiddleware } from '../middleware/auth';
import { workspaceMiddleware } from '../lib/workspace';
import { userRateLimit } from '../middleware/rate-limit';
import { createSupabaseAdmin } from '@postinger/db';
import { DB_ERROR_CODES, isDbError } from '../lib/db-errors';
import { headTigrisObject } from '../lib/tigris';
import { csvTemplate, parseCsv } from '../lib/csv';
import { isSupportedTimezone, localDateTimeToIso } from '../lib/timezone';
import { importWorkspaceMediaFromUrl, isSafePublicHttpsUrl } from '../services/media';
import type { AppEnv } from '../types';

export const bulkRoutes = new Hono<AppEnv>();
bulkRoutes.use('*', authMiddleware);
bulkRoutes.use('*', workspaceMiddleware);

const MAX_FILE_BYTES = 256 * 1024;
const EXPECTED_HEADERS = ['caption','scheduled_at','timezone','target_accounts','media_filename','youtube_title','youtube_privacy','tiktok_privacy','tiktok_music_consent'];

const DryRunSchema = z.object({
  csv: z.string().min(1).max(MAX_FILE_BYTES),
  fileName: z.string().trim().min(1).max(200).default('import.csv'),
});

const ImportSchema = DryRunSchema.extend({
  idempotencyKey: z.string().trim().min(8).max(128),
});

type RowResult = {
  rowNumber: number;
  status: 'valid' | 'invalid';
  errors: string[];
  normalized?: {
    caption: string;
    scheduledAtIso: string;
    timezone: string;
    targetAccountIds: string[];
    platforms: Phase1Platform[];
    mediaAssetIds: string[];
    mediaUrls: string[];
    platformOptions: Record<string, unknown>;
  };
};

function normalizeHeader(h: string) { return h.trim().toLowerCase(); }

function validateHeaders(headers: string[]): string[] {
  const normalized = headers.map(normalizeHeader);
  const missing = EXPECTED_HEADERS.filter((h) => !normalized.includes(h));
  if (missing.length > 0) return [`Header CSV wajib hilang: ${missing.join(', ')}`];
  return [];
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function parseTargetTokens(raw: string): string[] {
  return raw.split(';').map((s) => s.trim()).filter(Boolean);
}

function makeRowKey(row: Record<string, string>) {
  return [row.caption, row.scheduled_at, row.timezone, row.target_accounts, row.media_filename, row.youtube_title, row.youtube_privacy, row.tiktok_privacy, row.tiktok_music_consent].map((v) => (v ?? '').trim()).join('|');
}

async function loadOwnedResources(c: any) {
  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');
  const [{ data: accounts, error: accErr }, { data: media, error: mediaErr }] = await Promise.all([
    supabaseUser.from('social_accounts').select('id, platform, platform_account_id, account_name, status').eq('workspace_id', workspace.id),
    supabaseUser.from('media_assets').select('id, object_key, content_type, size_bytes, status').eq('workspace_id', workspace.id).neq('status', 'deleted'),
  ]);
  if (accErr || mediaErr) throw new Error('LOAD_FAILED');
  return {
    accounts: (accounts ?? []) as any[],
    media: (media ?? []) as any[],
  };
}

function resolveTargets(tokens: string[], accounts: any[]): { ids: string[]; platforms: Phase1Platform[]; errors: string[] } {
  const ids: string[] = [];
  const platforms: Phase1Platform[] = [];
  const errors: string[] = [];
  for (const token of tokens) {
    const byId = accounts.find((a) => a.id === token);
    let acc = byId;
    if (!acc && token.includes(':')) {
      const [pRaw, ...rest] = token.split(':');
      const name = rest.join(':').trim().toLowerCase();
      const p = pRaw.trim().toLowerCase();
      acc = accounts.find((a) => a.platform === p && ((a.account_name || '').toLowerCase() === name || (a.platform_account_id || '').toLowerCase() === name));
    }
    if (!acc) { errors.push(`Akun tujuan tidak ditemukan/milik Anda: ${token}`); continue; }
    if (acc.status !== 'connected') { errors.push(`Akun belum terhubung: ${token}`); continue; }
    if (!ids.includes(acc.id)) { ids.push(acc.id); platforms.push(acc.platform); }
  }
  if (ids.length === 0 && errors.length === 0) errors.push('Pilih minimal satu akun tujuan.');
  return { ids, platforms, errors };
}

function resolveMedia(filename: string, media: any[]): { asset: any | null; error: string | null } {
  if (!filename.trim()) return { asset: null, error: null };
  const needle = filename.trim().toLowerCase();
  const match = media.find((m) => {
    const key = String(m.object_key || '').toLowerCase();
    const tail = key.split('/').pop() || '';
    // object key is uploads/{user}/{uuid}-{sanitizedFilename}
    const afterUuid = tail.replace(/^[0-9a-f-]{36}-/i, '');
    return tail === needle || afterUuid === needle || key.endsWith('/' + needle);
  });
  if (!match) return { asset: null, error: `Media tidak ditemukan di library: ${filename}` };
  if (match.status !== 'pending') return { asset: null, error: `Media harus berstatus belum dipakai (pending): ${filename}` };
  return { asset: match, error: null };
}

function splitMultiValue(raw: string): string[] {
  return raw.split(/[;|]/).map((s) => s.trim()).filter(Boolean);
}

async function validateRow(row: Record<string, string>, rowNumber: number, ctx: { accounts: any[]; media: any[] }): Promise<RowResult> {
  const errors: string[] = [];
  const caption = (row.caption || '').trim();
  if (!caption) errors.push(MESSAGES_ID.CAPTION_REQUIRED);
  if (caption.length > CAPTION_MAX_LENGTH) errors.push(`Caption maksimal ${CAPTION_MAX_LENGTH} karakter.`);

  const tzRaw = (row.timezone || '').trim() || 'Asia/Jakarta';
  if (!isSupportedTimezone(tzRaw)) errors.push('Timezone tidak didukung. Gunakan Asia/Jakarta, Asia/Makassar, atau Asia/Jayapura.');
  const schedRaw = (row.scheduled_at || '').trim();
  let scheduledAtIso: string | null = null;
  if (!schedRaw) errors.push('scheduled_at wajib diisi.');
  else if (schedRaw.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(schedRaw)) {
    const d = new Date(schedRaw);
    if (Number.isNaN(d.getTime())) errors.push(MESSAGES_ID.INVALID_SCHEDULED_AT);
    else scheduledAtIso = d.toISOString();
  } else {
    const iso = isSupportedTimezone(tzRaw) ? localDateTimeToIso(schedRaw, tzRaw) : null;
    if (!iso) errors.push('Format scheduled_at/timezone tidak valid. Contoh: 2026-12-20T09:00:00 + Asia/Jakarta.');
    else scheduledAtIso = new Date(iso).toISOString();
  }
  if (scheduledAtIso && new Date(scheduledAtIso).getTime() < Date.now() - 60_000) {
    errors.push('Waktu jadwal sudah lewat.');
  }

  const targetTokens = parseTargetTokens(row.target_accounts || '');
  const targets = resolveTargets(targetTokens, ctx.accounts);
  errors.push(...targets.errors);

  const filenames = splitMultiValue(row.media_filename || '');
  const mediaAssets: any[] = [];
  for (const fname of filenames) {
    const res = resolveMedia(fname, ctx.media);
    if (res.error) errors.push(res.error);
    else if (res.asset) mediaAssets.push(res.asset);
  }

  const mediaUrls = splitMultiValue(row.media_urls || '');
  for (const url of mediaUrls) {
    if (!UploadFromUrlSchema.safeParse({ url }).success || !isSafePublicHttpsUrl(url)) {
      errors.push(`${MESSAGES_ID.INVALID_MEDIA_URL} (${url})`);
    }
  }

  const totalMediaCount = mediaAssets.length + mediaUrls.length;
  if (totalMediaCount > MAX_CAROUSEL_ITEMS) {
    errors.push(MESSAGES_ID.CAROUSEL_TOO_MANY_ITEMS);
  }

  const platformOptions: Record<string, unknown> = {};
  if (targets.platforms.includes('youtube')) {
    const title = (row.youtube_title || '').trim();
    if (!title) errors.push(MESSAGES_ID.YOUTUBE_TITLE_INVALID);
    platformOptions.youtube = { title, description: '', privacyStatus: (row.youtube_privacy || 'private').trim() || 'private' };
  }
  if (targets.platforms.includes('tiktok')) {
    const privacy = (row.tiktok_privacy || '').trim();
    if (!privacy) errors.push(MESSAGES_ID.TIKTOK_PRIVACY_REQUIRED);
    const musicConsentRaw = (row.tiktok_music_consent || '').trim().toLowerCase();
    const musicConsent = ['true', 'yes', '1', 'y'].includes(musicConsentRaw);
    if (!musicConsent) errors.push(MESSAGES_ID.TIKTOK_MUSIC_CONSENT_REQUIRED);
    platformOptions.tiktok = { privacyLevel: privacy, disableComment: false, disableDuet: false, disableStitch: false, musicConsent: musicConsent ? true : false };
  }

  // platform/media compatibility (same as single-post)
  if (targets.platforms.length > 0) {
    if (mediaUrls.length === 0) {
      const contentTypes = mediaAssets.map((a) => String(a.content_type));
      const mediaErr = mediaRequirementError(targets.platforms, contentTypes);
      if (mediaErr) {
        errors.push(mediaErr);
      } else if (mediaAssets.length > 0) {
        const metaErr = validateMediaMetadataList(
          targets.platforms,
          mediaAssets.map((a) => ({ contentType: String(a.content_type), sizeBytes: Number(a.size_bytes ?? 0) }))
        );
        if (metaErr) errors.push(metaErr);
      }
    } else if (totalMediaCount > 1) {
      for (const p of targets.platforms) {
        const carousel = PLATFORM_RULES[p].carousel;
        if (!carousel) {
          errors.push(MESSAGES_ID.CAROUSEL_PLATFORM_NOT_SUPPORTED);
          break;
        }
        if (totalMediaCount > carousel.maxItems) {
          errors.push(p === 'pinterest' ? MESSAGES_ID.PINTEREST_CAROUSEL_MAX_ITEMS : MESSAGES_ID.CAROUSEL_TOO_MANY_ITEMS);
          break;
        }
      }
    }
    const captionErr = validatePlatformOptionsForPost(caption, targets.platforms, platformOptions as any);
    if (captionErr) errors.push(captionErr);
  }

  // validate via CreatePostSchema shape for schedule/caption sanity where possible
  if (scheduledAtIso && targets.ids.length > 0 && caption) {
    const schemaCheck = CreatePostSchema.safeParse({
      caption,
      scheduledAt: scheduledAtIso,
      targetAccountIds: targets.ids,
      mediaAssetIds: mediaAssets.map((a) => String(a.id)),
      platformOptions,
      publishNow: false,
    });
    if (!schemaCheck.success) {
      errors.push(schemaCheck.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT);
    }
  }

  return {
    rowNumber,
    status: errors.length === 0 ? 'valid' : 'invalid',
    errors: [...new Set(errors)],
    normalized: errors.length === 0 && scheduledAtIso ? {
      caption,
      scheduledAtIso,
      timezone: tzRaw,
      targetAccountIds: targets.ids,
      platforms: targets.platforms,
      mediaAssetIds: mediaAssets.map((a) => String(a.id)),
      mediaUrls,
      platformOptions,
    } : undefined,
  };
}

bulkRoutes.get('/template', async (c) => {
  return new Response(csvTemplate(), {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="postinger-bulk-template.csv"',
      'Cache-Control': 'no-store',
    },
  });
});

bulkRoutes.post('/dry-run', userRateLimit('bulk:dry-run', 10, 60_000), async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = DryRunSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT }, 400);
  const csv = parsed.data.csv;
  if (new TextEncoder().encode(csv).byteLength > MAX_FILE_BYTES) return c.json({ error: `Ukuran CSV maksimal ${MAX_FILE_BYTES / 1024} KB.` }, 400);

  let resources;
  try { resources = await loadOwnedResources(c); } catch { return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500); }

  const parsedCsv = parseCsv(csv, MAX_BULK_CSV_ROWS);
  const headerErrors = parsedCsv.headers.length ? validateHeaders(parsedCsv.headers) : ['Header CSV tidak ditemukan.'];
  if (headerErrors.length > 0 || parsedCsv.errors.length > 0) {
    return c.json({ ok: false, errors: [...headerErrors, ...parsedCsv.errors], rows: [], summary: { total: 0, valid: 0, invalid: 0 } }, 200);
  }

  const results: RowResult[] = [];
  const seenKeys = new Set<string>();
  for (let i = 0; i < parsedCsv.rows.length; i++) {
    const row = parsedCsv.rows[i];
    const rowNumber = i + 2; // header is row 1
    const r = await validateRow(row, rowNumber, resources);
    const key = makeRowKey(row);
    if (r.status === 'valid') {
      if (seenKeys.has(key)) {
        r.status = 'invalid';
        r.errors = ['Baris duplikat di file CSV.'];
        r.normalized = undefined;
      } else {
        seenKeys.add(key);
      }
    }
    results.push(r);
  }

  const valid = results.filter((r) => r.status === 'valid').length;
  const invalid = results.length - valid;
  return c.json({
    ok: invalid === 0,
    errors: [],
    rows: results.map((r) => ({ rowNumber: r.rowNumber, status: r.status, errors: r.errors })),
    summary: { total: results.length, valid, invalid, maxRows: MAX_BULK_CSV_ROWS, maxFileBytes: MAX_FILE_BYTES },
  }, 200);
});

bulkRoutes.post('/import', userRateLimit('bulk:import', 5, 60_000), async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = ImportSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT }, 400);
  const { csv, fileName, idempotencyKey } = parsed.data;
  if (new TextEncoder().encode(csv).byteLength > MAX_FILE_BYTES) return c.json({ error: `Ukuran CSV maksimal ${MAX_FILE_BYTES / 1024} KB.` }, 400);

  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');
  const env = c.env;

  let resources;
  try { resources = await loadOwnedResources(c); } catch { return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500); }

  const parsedCsv = parseCsv(csv, MAX_BULK_CSV_ROWS);
  const headerErrors = parsedCsv.headers.length ? validateHeaders(parsedCsv.headers) : ['Header CSV tidak ditemukan.'];
  if (headerErrors.length > 0 || parsedCsv.errors.length > 0) {
    return c.json({ error: [...headerErrors, ...parsedCsv.errors][0] }, 400);
  }

  const fileHash = await sha256Hex(csv);
  // Idempotency: existing import for same user+key
  const { data: existing } = await (supabaseUser as any).from('bulk_imports')
    .select('id, status, total_rows, created_count, failed_count, duplicate_count, error_summary')
    .eq('workspace_id', workspace.id)
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle();
  if (existing) {
    const { data: existingRows } = await (supabaseUser as any).from('bulk_import_rows')
      .select('row_number, status, error_message, post_id')
      .eq('import_id', (existing as any).id)
      .order('row_number', { ascending: true });
    return c.json({ import: existing, rows: existingRows ?? [], duplicateImport: true }, 200);
  }

  // Validate rows
  const results: RowResult[] = [];
  const seenKeys = new Set<string>();
  for (let i = 0; i < parsedCsv.rows.length; i++) {
    const row = parsedCsv.rows[i];
    const rowNumber = i + 2;
    const r = await validateRow(row, rowNumber, resources);
    const key = makeRowKey(row);
    if (r.status === 'valid') {
      if (seenKeys.has(key)) { r.status = 'invalid'; r.errors = ['Baris duplikat di file CSV.']; r.normalized = undefined; }
      else seenKeys.add(key);
    }
    (r as any)._rowKey = await sha256Hex(key);
    results.push(r);
  }

  const validRows = results.filter((r) => r.status === 'valid');

  // Create import record
  const { data: imp, error: impErr } = await (supabaseUser as any).from('bulk_imports')
    .insert({
      user_id: user.id,
      workspace_id: workspace.id,
      idempotency_key: idempotencyKey,
      file_name: fileName,
      file_hash: fileHash,
      status: 'processing',
      total_rows: results.length,
      created_count: 0,
      failed_count: 0,
      duplicate_count: 0,
    })
    .select('id')
    .single();
  if (impErr || !imp) {
    // unique conflict => concurrent same import
    if (isDbError(impErr, '23505')) {
      const { data: ex2 } = await (supabaseUser as any).from('bulk_imports').select('id, status, total_rows, created_count, failed_count, duplicate_count, error_summary').eq('workspace_id', workspace.id).eq('idempotency_key', idempotencyKey).maybeSingle();
      return c.json({ import: ex2, rows: [], duplicateImport: true }, 200);
    }
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }

  let createdCount = 0;
  let failedCount = 0;
  let duplicateCount = 0;
  const rowOut: any[] = [];

  for (const r of results) {
    const rowKey = (r as any)._rowKey as string;
    if (r.status === 'invalid' || !r.normalized) {
      failedCount++;
      rowOut.push({ row_number: r.rowNumber, row_key: rowKey, status: 'rejected', error_message: r.errors.join(' | ') });
      continue;
    }
    const n = r.normalized;
    try {
      const importedAssets: any[] = [];
      for (const url of n.mediaUrls) {
        const imported = await importWorkspaceMediaFromUrl({
          db: supabaseUser,
          env,
          workspaceId: workspace.id,
          userId: user.id,
          input: { url },
          skipPendingQuota: true,
        });
        if (!imported.ok) throw new Error(imported.message);
        importedAssets.push(imported.asset);
      }

      const existingAssets: any[] = [];
      for (const assetId of n.mediaAssetIds) {
        const asset = resources.media.find((m: any) => m.id === assetId);
        if (!asset) throw new Error(MESSAGES_ID.MEDIA_OWNERSHIP_INVALID);
        const exists = await headTigrisObject({
          accessKeyId: env.TIGRIS_ACCESS_KEY_ID,
          secretAccessKey: env.TIGRIS_SECRET_ACCESS_KEY,
          bucket: env.TIGRIS_BUCKET,
          endpoint: env.TIGRIS_ENDPOINT,
          region: env.TIGRIS_REGION,
          objectKey: asset.object_key,
        });
        if (exists !== true) throw new Error(MESSAGES_ID.MEDIA_UPLOAD_INCOMPLETE);
        existingAssets.push(asset);
      }

      const allAssets = [...existingAssets, ...importedAssets];
      const allMediaIds = allAssets.map((a) => String(a.id));
      if (n.mediaUrls.length > 0 && n.platforms.length > 0) {
        const mediaErr = mediaRequirementError(n.platforms, allAssets.map((a) => String(a.content_type)));
        if (mediaErr) throw new Error(mediaErr);
        const metaErr = validateMediaMetadataList(
          n.platforms,
          allAssets.map((a) => ({ contentType: String(a.content_type), sizeBytes: Number(a.size_bytes ?? 0) }))
        );
        if (metaErr) throw new Error(metaErr);
      }

      // insert post
      const { data: post, error: postError } = await supabaseUser
        .from('posts')
        .insert({
          user_id: user.id,
          workspace_id: workspace.id,
          caption: n.caption,
          media_asset_ids: allMediaIds,
          scheduled_at: n.scheduledAtIso,
          status: 'scheduled',
        })
        .select('id')
        .single();
      if (postError || !post) {
        throw new Error(postError?.message || 'Gagal membuat post.');
      }

      // attach media atomically
      const attachedIds: string[] = [];
      if (allMediaIds.length > 0) {
        const supabaseAdmin = createSupabaseAdmin(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
        for (const assetId of allMediaIds) {
          const { data: attached } = await supabaseAdmin
            .from('media_assets')
            .update({ status: 'attached', attached_post_id: (post as any).id })
            .eq('id', assetId)
            .eq('workspace_id', workspace.id)
            .eq('status', 'pending')
            .select('id')
            .maybeSingle();
          if (!attached) {
            for (const rollbackId of attachedIds) {
              await supabaseAdmin.from('media_assets').update({ status: 'pending', attached_post_id: null }).eq('id', rollbackId).eq('workspace_id', workspace.id);
              const rm = resources.media.find((x: any) => x.id === rollbackId);
              if (rm) rm.status = 'pending';
            }
            await supabaseUser.from('posts').delete().eq('id', (post as any).id).eq('workspace_id', workspace.id);
            throw new Error(MESSAGES_ID.MEDIA_ALREADY_ATTACHED);
          }
          attachedIds.push(assetId);
          const m = resources.media.find((x: any) => x.id === assetId);
          if (m) m.status = 'attached';
        }
      }

      const targetAccounts = resources.accounts.filter((a: any) => n.targetAccountIds.includes(a.id));
      const targetInserts = targetAccounts.map((acc: any) => ({
        post_id: (post as any).id,
        user_id: user.id,
        workspace_id: workspace.id,
        social_account_id: acc.id,
        platform: acc.platform,
        status: 'pending' as const,
        platform_options: (n.platformOptions as any)?.[acc.platform] ?? {},
      }));
      const { error: targetsError } = await supabaseUser.from('post_targets').insert(targetInserts);
      if (targetsError) {
        if (attachedIds.length > 0) {
          const supabaseAdmin = createSupabaseAdmin(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
          for (const rollbackId of attachedIds) {
            await supabaseAdmin.from('media_assets').update({ status: 'pending', attached_post_id: null }).eq('id', rollbackId).eq('workspace_id', workspace.id);
            const m = resources.media.find((x: any) => x.id === rollbackId);
            if (m) m.status = 'pending';
          }
        }
        await supabaseUser.from('posts').delete().eq('id', (post as any).id).eq('workspace_id', workspace.id);
        throw new Error('Gagal membuat target posting.');
      }

      createdCount++;
      rowOut.push({ row_number: r.rowNumber, row_key: rowKey, status: 'created', post_id: (post as any).id, error_message: null });
    } catch (e: any) {
      failedCount++;
      rowOut.push({ row_number: r.rowNumber, row_key: rowKey, status: 'failed', error_message: String(e?.message || 'Gagal memproses baris.').slice(0, 500) });
    }
  }

  const finalStatus = failedCount === 0 ? 'completed' : (createdCount > 0 ? 'completed_with_errors' : 'failed');
  const errorSummary = failedCount > 0 ? `${failedCount} baris gagal/ditolak.` : null;
  await (supabaseUser as any).from('bulk_imports').update({
    status: finalStatus,
    created_count: createdCount,
    failed_count: failedCount,
    duplicate_count: duplicateCount,
    error_summary: errorSummary,
    updated_at: new Date().toISOString(),
  }).eq('id', (imp as any).id).eq('workspace_id', workspace.id);

  // insert row results (best-effort; import summary is already persisted)
  if (rowOut.length > 0) {
    const payload = rowOut.map((r) => ({ import_id: (imp as any).id, user_id: user.id, workspace_id: workspace.id, ...r }));
    await (supabaseUser as any).from('bulk_import_rows').insert(payload);
  }

  const { data: finalImport } = await (supabaseUser as any).from('bulk_imports')
    .select('id, status, total_rows, created_count, failed_count, duplicate_count, error_summary, created_at')
    .eq('id', (imp as any).id)
    .eq('workspace_id', workspace.id)
    .maybeSingle();

  return c.json({ import: finalImport, rows: rowOut.map(({ row_key, ...r }) => r), duplicateImport: false }, 200);
});

export async function _testBulkHelpers() { return { parseTargetTokens, makeRowKey, validateHeaders }; }
