import { Hono } from 'hono';
import { z } from 'zod';
import {
  CAPTION_MAX_LENGTH,
  CreateDraftSchema,
  CreatePostSchema,
  MAX_BULK_CSV_ROWS,
  MAX_CAROUSEL_ITEMS,
  MESSAGES_ID,
  PLATFORM_RULES,
  TikTokOptionsSchema,
  UploadFromUrlSchema,
  YouTubeOptionsSchema,
  mediaRequirementError,
  validateMediaMetadataList,
  validatePlatformOptionsForPost,
  type Phase1Platform,
} from '@jadwaloka/shared';
import { createSupabaseAdmin } from '@jadwaloka/db';
import { isDbError } from '../lib/db-errors';
import { csvTemplate, parseCsv } from '../lib/csv';
import { getWorkspacePlan } from '../lib/plans';
import {
  createDraftPost,
  createScheduledPost,
  validatePublishablePost,
} from '../lib/post-creation';
import { headTigrisObject } from '../lib/tigris';
import { isSupportedTimezone, localDateTimeToIso } from '../lib/timezone';
import { hasWorkspaceRole, workspaceMiddleware } from '../lib/workspace';
import { authMiddleware } from '../middleware/auth';
import { userRateLimit } from '../middleware/rate-limit';
import { importWorkspaceMediaFromUrl, isSafePublicHttpsUrl } from '../services/media';
import { deleteOrCancelWorkspacePost, submitWorkspacePost } from '../services/posts';
import type { AppEnv, WorkspaceRole } from '../types';

export const bulkRoutes = new Hono<AppEnv>();
bulkRoutes.use('*', authMiddleware);
bulkRoutes.use('*', workspaceMiddleware);

const MAX_FILE_BYTES = 256 * 1024;
const EXPECTED_HEADERS = [
  'caption',
  'scheduled_at',
  'timezone',
  'target_accounts',
  'media_filename',
  'youtube_title',
  'youtube_privacy',
  'tiktok_privacy',
  'tiktok_music_consent',
];
const VALID_BULK_POST_STATUSES = ['draft', 'pending_approval', 'scheduled'] as const;
type BulkPostStatus = (typeof VALID_BULK_POST_STATUSES)[number];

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
  postStatus: BulkPostStatus | null;
  errors: string[];
  normalized?: {
    postStatus: BulkPostStatus;
    caption: string;
    scheduledAtIso: string | null;
    timezone: string;
    targetAccountIds: string[];
    platforms: Phase1Platform[];
    mediaAssetIds: string[];
    mediaUrls: string[];
    platformOptions: Record<string, unknown>;
  };
};

function normalizeHeader(h: string) {
  return h.trim().toLowerCase();
}

function normalizeRowKeys(row: Record<string, string>): Record<string, string> {
  const normalized: Record<string, string> = {};
  for (const [key, value] of Object.entries(row)) {
    normalized[normalizeHeader(key)] = value;
  }
  return normalized;
}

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
  return raw
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
}

function resolveRowStatus(
  statusRaw: string,
  schedRaw: string
): { postStatus: BulkPostStatus | null; error: string | null } {
  const normalized = statusRaw.trim().toLowerCase();
  if (normalized) {
    if ((VALID_BULK_POST_STATUSES as readonly string[]).includes(normalized)) {
      return { postStatus: normalized as BulkPostStatus, error: null };
    }
    return {
      postStatus: null,
      error: 'Status tidak valid. Gunakan draft, pending_approval, atau scheduled.',
    };
  }
  return {
    postStatus: schedRaw.trim() ? 'scheduled' : 'draft',
    error: null,
  };
}

function makeRowKey(row: Record<string, string>) {
  return [
    row.caption,
    row.scheduled_at,
    row.timezone,
    row.target_accounts,
    row.media_filename,
    row.media_urls,
    row.youtube_title,
    row.youtube_privacy,
    row.tiktok_privacy,
    row.tiktok_music_consent,
    row.status,
  ]
    .map((v) => (v ?? '').trim())
    .join('|');
}

async function loadOwnedResources(c: any) {
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');
  const [{ data: accounts, error: accErr }, { data: media, error: mediaErr }] = await Promise.all([
    supabaseUser
      .from('social_accounts')
      .select('id, platform, platform_account_id, account_name, status')
      .eq('workspace_id', workspace.id),
    supabaseUser
      .from('media_assets')
      .select('id, object_key, content_type, size_bytes, status')
      .eq('workspace_id', workspace.id)
      .neq('status', 'deleted'),
  ]);
  if (accErr || mediaErr) throw new Error('LOAD_FAILED');
  return {
    accounts: (accounts ?? []) as any[],
    media: (media ?? []) as any[],
  };
}

function resolveTargets(
  tokens: string[],
  accounts: any[],
  options?: { allowEmpty?: boolean }
): { ids: string[]; platforms: Phase1Platform[]; errors: string[] } {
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
      acc = accounts.find(
        (a) =>
          a.platform === p &&
          ((a.account_name || '').toLowerCase() === name ||
            (a.platform_account_id || '').toLowerCase() === name)
      );
    }
    if (!acc) {
      errors.push(`Akun tujuan tidak ditemukan/milik Anda: ${token}`);
      continue;
    }
    if (acc.status !== 'connected') {
      errors.push(`Akun belum terhubung: ${token}`);
      continue;
    }
    if (!ids.includes(acc.id)) {
      ids.push(acc.id);
      platforms.push(acc.platform);
    }
  }
  if (!options?.allowEmpty && ids.length === 0 && errors.length === 0) {
    errors.push('Pilih minimal satu akun tujuan.');
  }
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
  if (match.status !== 'pending') {
    return { asset: null, error: `Media harus berstatus belum dipakai (pending): ${filename}` };
  }
  return { asset: match, error: null };
}

function splitMultiValue(raw: string): string[] {
  return raw
    .split(/[;|]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

async function validateRow(
  rawRow: Record<string, string>,
  rowNumber: number,
  ctx: { accounts: any[]; media: any[]; role: WorkspaceRole }
): Promise<RowResult> {
  const row = normalizeRowKeys(rawRow);
  const errors: string[] = [];

  const schedRaw = (row.scheduled_at || '').trim();
  const statusRes = resolveRowStatus(row.status || '', schedRaw);
  if (statusRes.error) errors.push(statusRes.error);
  const postStatus = statusRes.postStatus;

  if (postStatus === 'scheduled' && !hasWorkspaceRole(ctx.role, ['owner', 'admin'])) {
    errors.push(MESSAGES_ID.APPROVAL_REQUIRED);
  }

  const isDraft = postStatus === 'draft';
  const caption = (row.caption || '').trim();
  if (!isDraft && !caption) errors.push(MESSAGES_ID.CAPTION_REQUIRED);
  if (caption.length > CAPTION_MAX_LENGTH) {
    errors.push(`Caption maksimal ${CAPTION_MAX_LENGTH} karakter.`);
  }

  const tzRaw = (row.timezone || '').trim() || 'Asia/Jakarta';
  if (!isSupportedTimezone(tzRaw)) {
    errors.push('Timezone tidak didukung. Gunakan Asia/Jakarta, Asia/Makassar, atau Asia/Jayapura.');
  }

  let scheduledAtIso: string | null = null;
  if (!schedRaw) {
    if (postStatus === 'scheduled') {
      errors.push('scheduled_at wajib diisi.');
    }
  } else if (schedRaw.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(schedRaw)) {
    const d = new Date(schedRaw);
    if (Number.isNaN(d.getTime())) errors.push(MESSAGES_ID.INVALID_SCHEDULED_AT);
    else scheduledAtIso = d.toISOString();
  } else {
    const iso = isSupportedTimezone(tzRaw) ? localDateTimeToIso(schedRaw, tzRaw) : null;
    if (!iso) {
      errors.push('Format scheduled_at/timezone tidak valid. Contoh: 2026-12-20T09:00:00 + Asia/Jakarta.');
    } else {
      scheduledAtIso = new Date(iso).toISOString();
    }
  }
  if (scheduledAtIso && !isDraft && new Date(scheduledAtIso).getTime() < Date.now() - 60_000) {
    errors.push('Waktu jadwal sudah lewat.');
  }

  const targetTokens = parseTargetTokens(row.target_accounts || '');
  const targets = resolveTargets(targetTokens, ctx.accounts, { allowEmpty: isDraft });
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
  if (isDraft && !caption && totalMediaCount === 0) {
    errors.push(MESSAGES_ID.DRAFT_EMPTY);
  }

  const platformOptions: Record<string, unknown> = {};
  const youtubeTitle = (row.youtube_title || '').trim();
  const youtubePrivacy = (row.youtube_privacy || '').trim();
  const tiktokPrivacy = (row.tiktok_privacy || '').trim();
  const musicConsentRaw = (row.tiktok_music_consent || '').trim().toLowerCase();
  const musicConsent = ['true', 'yes', '1', 'y'].includes(musicConsentRaw);

  if (isDraft) {
    if (youtubeTitle) {
      const candidate = {
        title: youtubeTitle,
        description: '',
        privacyStatus: youtubePrivacy || 'private',
      };
      const parsedYt = YouTubeOptionsSchema.safeParse(candidate);
      if (!parsedYt.success) {
        errors.push(parsedYt.error.issues[0]?.message ?? MESSAGES_ID.YOUTUBE_TITLE_INVALID);
      } else {
        platformOptions.youtube = parsedYt.data;
      }
    } else if (youtubePrivacy && !['public', 'unlisted', 'private'].includes(youtubePrivacy)) {
      errors.push(MESSAGES_ID.YOUTUBE_PRIVACY_INVALID);
    }

    if (tiktokPrivacy) {
      const candidate = {
        privacyLevel: tiktokPrivacy,
        disableComment: false,
        disableDuet: false,
        disableStitch: false,
        musicConsent,
      };
      if (musicConsent) {
        const parsedTt = TikTokOptionsSchema.safeParse(candidate);
        if (!parsedTt.success) {
          errors.push(parsedTt.error.issues[0]?.message ?? MESSAGES_ID.TIKTOK_PRIVACY_REQUIRED);
        } else {
          platformOptions.tiktok = parsedTt.data;
        }
      } else if (
        !['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'].includes(
          tiktokPrivacy
        )
      ) {
        errors.push(MESSAGES_ID.TIKTOK_PRIVACY_REQUIRED);
      }
    }
  } else {
    if (targets.platforms.includes('youtube')) {
      if (!youtubeTitle) errors.push(MESSAGES_ID.YOUTUBE_TITLE_INVALID);
      platformOptions.youtube = {
        title: youtubeTitle,
        description: '',
        privacyStatus: youtubePrivacy || 'private',
      };
    }
    if (targets.platforms.includes('tiktok')) {
      if (!tiktokPrivacy) errors.push(MESSAGES_ID.TIKTOK_PRIVACY_REQUIRED);
      if (!musicConsent) errors.push(MESSAGES_ID.TIKTOK_MUSIC_CONSENT_REQUIRED);
      platformOptions.tiktok = {
        privacyLevel: tiktokPrivacy,
        disableComment: false,
        disableDuet: false,
        disableStitch: false,
        musicConsent: musicConsent ? true : false,
      };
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
            mediaAssets.map((a) => ({
              contentType: String(a.content_type),
              sizeBytes: Number(a.size_bytes ?? 0),
            }))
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
            errors.push(
              p === 'pinterest'
                ? MESSAGES_ID.PINTEREST_CAROUSEL_MAX_ITEMS
                : MESSAGES_ID.CAROUSEL_TOO_MANY_ITEMS
            );
            break;
          }
        }
      }
      const captionErr = validatePlatformOptionsForPost(
        caption,
        targets.platforms,
        platformOptions as any
      );
      if (captionErr) errors.push(captionErr);
    }
  }

  // validate schema shape where applicable
  if (postStatus === 'scheduled' && scheduledAtIso && targets.ids.length > 0 && caption) {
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
  } else if (postStatus === 'pending_approval' && targets.ids.length > 0 && caption) {
    const schemaCheck = CreateDraftSchema.safeParse({
      caption,
      scheduledAt: scheduledAtIso,
      targetAccountIds: targets.ids,
      mediaAssetIds: mediaAssets.map((a) => String(a.id)),
      platformOptions,
    });
    if (!schemaCheck.success) {
      errors.push(schemaCheck.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT);
    }
  } else if (postStatus === 'draft' && (caption || mediaAssets.length > 0)) {
    const schemaCheck = CreateDraftSchema.safeParse({
      caption,
      scheduledAt: scheduledAtIso,
      targetAccountIds: targets.ids,
      mediaAssetIds: mediaAssets.map((a) => String(a.id)),
      platformOptions,
    });
    if (!schemaCheck.success) {
      errors.push(schemaCheck.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT);
    }
  }

  const canNormalize =
    errors.length === 0 &&
    postStatus !== null &&
    (postStatus !== 'scheduled' || Boolean(scheduledAtIso));

  return {
    rowNumber,
    status: errors.length === 0 ? 'valid' : 'invalid',
    postStatus,
    errors: [...new Set(errors)],
    normalized: canNormalize
      ? {
          postStatus,
          caption,
          scheduledAtIso,
          timezone: tzRaw,
          targetAccountIds: targets.ids,
          platforms: targets.platforms,
          mediaAssetIds: mediaAssets.map((a) => String(a.id)),
          mediaUrls,
          platformOptions,
        }
      : undefined,
  };
}

bulkRoutes.get('/template', async () => {
  return new Response(csvTemplate(), {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="jadwaloka-bulk-template.csv"',
      'Cache-Control': 'no-store',
    },
  });
});

bulkRoutes.post('/dry-run', userRateLimit('bulk:dry-run', 10, 60_000), async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = DryRunSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT }, 400);
  }
  const csv = parsed.data.csv;
  if (new TextEncoder().encode(csv).byteLength > MAX_FILE_BYTES) {
    return c.json({ error: `Ukuran CSV maksimal ${MAX_FILE_BYTES / 1024} KB.` }, 400);
  }

  const workspace = c.get('workspace');
  let resources;
  try {
    resources = await loadOwnedResources(c);
  } catch {
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }

  const parsedCsv = parseCsv(csv, MAX_BULK_CSV_ROWS);
  const headerErrors = parsedCsv.headers.length
    ? validateHeaders(parsedCsv.headers)
    : ['Header CSV tidak ditemukan.'];
  if (headerErrors.length > 0 || parsedCsv.errors.length > 0) {
    return c.json(
      {
        ok: false,
        errors: [...headerErrors, ...parsedCsv.errors],
        rows: [],
        summary: { total: 0, valid: 0, invalid: 0 },
      },
      200
    );
  }

  const results: RowResult[] = [];
  const seenKeys = new Set<string>();
  for (let i = 0; i < parsedCsv.rows.length; i++) {
    const row = normalizeRowKeys(parsedCsv.rows[i]);
    const rowNumber = i + 2; // header is row 1
    const r = await validateRow(row, rowNumber, { ...resources, role: workspace.role });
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
  return c.json(
    {
      ok: invalid === 0,
      errors: [],
      rows: results.map((r) => ({
        rowNumber: r.rowNumber,
        status: r.status,
        postStatus: r.postStatus,
        errors: r.errors,
      })),
      summary: {
        total: results.length,
        valid,
        invalid,
        maxRows: MAX_BULK_CSV_ROWS,
        maxFileBytes: MAX_FILE_BYTES,
      },
    },
    200
  );
});

bulkRoutes.post('/import', userRateLimit('bulk:import', 5, 60_000), async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = ImportSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT }, 400);
  }
  const { csv, fileName, idempotencyKey } = parsed.data;
  if (new TextEncoder().encode(csv).byteLength > MAX_FILE_BYTES) {
    return c.json({ error: `Ukuran CSV maksimal ${MAX_FILE_BYTES / 1024} KB.` }, 400);
  }

  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');
  const env = c.env;

  let resources;
  try {
    resources = await loadOwnedResources(c);
  } catch {
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }

  const parsedCsv = parseCsv(csv, MAX_BULK_CSV_ROWS);
  const headerErrors = parsedCsv.headers.length
    ? validateHeaders(parsedCsv.headers)
    : ['Header CSV tidak ditemukan.'];
  if (headerErrors.length > 0 || parsedCsv.errors.length > 0) {
    return c.json({ error: [...headerErrors, ...parsedCsv.errors][0] }, 400);
  }

  // Validate rows before creating bulk_imports so role violations fail fast with 403.
  const results: RowResult[] = [];
  const seenKeys = new Set<string>();
  for (let i = 0; i < parsedCsv.rows.length; i++) {
    const row = normalizeRowKeys(parsedCsv.rows[i]);
    const rowNumber = i + 2;
    const r = await validateRow(row, rowNumber, { ...resources, role: workspace.role });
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
    (r as any)._rowKey = await sha256Hex(key);
    results.push(r);
  }

  if (
    !hasWorkspaceRole(workspace.role, ['owner', 'admin']) &&
    results.some((r) => r.postStatus === 'scheduled')
  ) {
    return c.json({ error: MESSAGES_ID.APPROVAL_REQUIRED }, 403);
  }

  const fileHash = await sha256Hex(csv);
  // Idempotency: existing import for same workspace+key
  const { data: existing } = await (supabaseUser as any)
    .from('bulk_imports')
    .select('id, status, total_rows, created_count, failed_count, duplicate_count, error_summary')
    .eq('workspace_id', workspace.id)
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle();
  if (existing) {
    const { data: existingRows } = await (supabaseUser as any)
      .from('bulk_import_rows')
      .select('row_number, status, error_message, post_id')
      .eq('import_id', (existing as any).id)
      .order('row_number', { ascending: true });
    return c.json({ import: existing, rows: existingRows ?? [], duplicateImport: true }, 200);
  }

  // Create import record
  const { data: imp, error: impErr } = await (supabaseUser as any)
    .from('bulk_imports')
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
      const { data: ex2 } = await (supabaseUser as any)
        .from('bulk_imports')
        .select('id, status, total_rows, created_count, failed_count, duplicate_count, error_summary')
        .eq('workspace_id', workspace.id)
        .eq('idempotency_key', idempotencyKey)
        .maybeSingle();
      return c.json({ import: ex2, rows: [], duplicateImport: true }, 200);
    }
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }

  const supabaseAdmin = createSupabaseAdmin(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
  let createdCount = 0;
  let failedCount = 0;
  let duplicateCount = 0;
  const rowOut: any[] = [];

  for (const r of results) {
    const rowKey = (r as any)._rowKey as string;
    if (r.status === 'invalid' || !r.normalized) {
      failedCount++;
      rowOut.push({
        row_number: r.rowNumber,
        row_key: rowKey,
        status: 'rejected',
        error_message: r.errors.join(' | '),
      });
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
        if (asset.status !== 'pending') throw new Error(MESSAGES_ID.MEDIA_ALREADY_ATTACHED);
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
      if (n.mediaUrls.length > 0 && n.platforms.length > 0 && n.postStatus !== 'draft') {
        const mediaErr = mediaRequirementError(
          n.platforms,
          allAssets.map((a) => String(a.content_type))
        );
        if (mediaErr) throw new Error(mediaErr);
        const metaErr = validateMediaMetadataList(
          n.platforms,
          allAssets.map((a) => ({
            contentType: String(a.content_type),
            sizeBytes: Number(a.size_bytes ?? 0),
          }))
        );
        if (metaErr) throw new Error(metaErr);
      }

      let postId: string;
      if (n.postStatus === 'draft') {
        const created = await createDraftPost({
          db: supabaseAdmin,
          adminDb: supabaseAdmin,
          env,
          workspaceId: workspace.id,
          userId: user.id,
          input: {
            caption: n.caption,
            scheduledAt: n.scheduledAtIso,
            targetAccountIds: n.targetAccountIds,
            mediaAssetIds: allMediaIds,
            platformOptions: n.platformOptions,
          },
        });
        if (!created.ok) throw new Error(created.error);
        postId = String(created.post.id);
      } else if (n.postStatus === 'pending_approval') {
        const validation = await validatePublishablePost({
          db: supabaseUser,
          adminDb: supabaseAdmin,
          env,
          workspaceId: workspace.id,
          caption: n.caption,
          targetAccountIds: n.targetAccountIds,
          mediaAssetIds: allMediaIds,
          platformOptions: n.platformOptions,
          allowExtraPlatformOptions: false,
          validatePlatformOptionsSchema: true,
        });
        if (!validation.ok) throw new Error(validation.error);

        const created = await createDraftPost({
          db: supabaseAdmin,
          adminDb: supabaseAdmin,
          env,
          workspaceId: workspace.id,
          userId: user.id,
          input: {
            caption: n.caption,
            scheduledAt: n.scheduledAtIso,
            targetAccountIds: n.targetAccountIds,
            mediaAssetIds: allMediaIds,
            platformOptions: n.platformOptions,
          },
        });
        if (!created.ok) throw new Error(created.error);

        const submitted = await submitWorkspacePost({
          db: supabaseAdmin,
          adminDb: supabaseAdmin,
          env,
          workspaceId: workspace.id,
          postId: String(created.post.id),
          userId: user.id,
          role: workspace.role,
          input: { scheduledAt: n.scheduledAtIso },
        });
        if (!submitted.ok) {
          await deleteOrCancelWorkspacePost({
            db: supabaseAdmin,
            adminDb: supabaseAdmin,
            workspaceId: workspace.id,
            postId: String(created.post.id),
            userId: user.id,
            role: workspace.role,
          });
          throw new Error(submitted.message);
        }
        postId = String(submitted.post.id);
      } else {
        if (!n.scheduledAtIso) throw new Error('scheduled_at wajib diisi.');
        const created = await createScheduledPost({
          db: supabaseAdmin,
          adminDb: supabaseAdmin,
          env,
          workspaceId: workspace.id,
          userId: user.id,
          planId: getWorkspacePlan(workspace),
          input: {
            caption: n.caption,
            scheduledAt: n.scheduledAtIso,
            targetAccountIds: n.targetAccountIds,
            mediaAssetIds: allMediaIds,
            platformOptions: n.platformOptions,
            publishNow: false,
          },
        });
        if (!created.ok) throw new Error(created.error);
        postId = String(created.post.id);
      }

      for (const assetId of allMediaIds) {
        const m = resources.media.find((x: any) => x.id === assetId);
        if (m) m.status = 'attached';
      }

      createdCount++;
      rowOut.push({
        row_number: r.rowNumber,
        row_key: rowKey,
        status: 'created',
        post_id: postId,
        error_message: null,
      });
    } catch (e: any) {
      failedCount++;
      rowOut.push({
        row_number: r.rowNumber,
        row_key: rowKey,
        status: 'failed',
        error_message: String(e?.message || 'Gagal memproses baris.').slice(0, 500),
      });
    }
  }

  const finalStatus =
    failedCount === 0 ? 'completed' : createdCount > 0 ? 'completed_with_errors' : 'failed';
  const errorSummary = failedCount > 0 ? `${failedCount} baris gagal/ditolak.` : null;
  await (supabaseUser as any)
    .from('bulk_imports')
    .update({
      status: finalStatus,
      created_count: createdCount,
      failed_count: failedCount,
      duplicate_count: duplicateCount,
      error_summary: errorSummary,
      updated_at: new Date().toISOString(),
    })
    .eq('id', (imp as any).id)
    .eq('workspace_id', workspace.id);

  // insert row results (best-effort; import summary is already persisted)
  if (rowOut.length > 0) {
    const payload = rowOut.map((r) => ({
      import_id: (imp as any).id,
      user_id: user.id,
      workspace_id: workspace.id,
      ...r,
    }));
    await (supabaseUser as any).from('bulk_import_rows').insert(payload);
  }

  const { data: finalImport } = await (supabaseUser as any)
    .from('bulk_imports')
    .select('id, status, total_rows, created_count, failed_count, duplicate_count, error_summary, created_at')
    .eq('id', (imp as any).id)
    .eq('workspace_id', workspace.id)
    .maybeSingle();

  return c.json(
    { import: finalImport, rows: rowOut.map(({ row_key, ...r }) => r), duplicateImport: false },
    200
  );
});

export async function _testBulkHelpers() {
  return { parseTargetTokens, makeRowKey, validateHeaders, resolveRowStatus };
}
