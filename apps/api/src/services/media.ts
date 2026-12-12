import { z } from 'zod';
import {
  FREE_TIER_QUOTAS,
  MESSAGES_ID,
  PresignUploadSchema,
  UploadFromUrlSchema,
  validateMediaFile,
} from '@postinger/shared';
import { decodeCursor, encodeCursor } from '../lib/pagination';
import { getStorageBytesUsed, loadWorkspacePlanLimits } from '../lib/plans';
import type { ProblemCode } from '../lib/problem-details';
import {
  createPresignedGetUrl,
  createPresignedPutUrl,
  deleteTigrisObject,
  putTigrisObject,
} from '../lib/tigris';
import type { Env } from '../types';

type DbClient = {
  from: (table: string) => any;
};

export type MediaServiceError = {
  ok: false;
  status: number;
  code: ProblemCode;
  message: string;
};

const DEFAULT_MEDIA_LIMIT = 50;
const MAX_MEDIA_LIMIT = 50;
const PRESIGN_EXPIRES_SECONDS = 300;
const PREVIEW_PRESIGN_EXPIRES_SECONDS = 900;
const PREVIEW_URL_CACHE_TTL_MS = 10 * 60 * 1000;
const PREVIEW_URL_CACHE_MAX = 500;
const MEDIA_SELECT =
  'id, user_id, object_key, content_type, size_bytes, status, attached_post_id, created_at';
const VALID_MEDIA_STATUSES = new Set(['pending', 'attached', 'deleting']);

type PreviewUrlCacheEntry = { url: string; expiresAt: number };
const previewUrlCache = new Map<string, PreviewUrlCacheEntry>();

export function clearPreviewUrlCache(): void {
  previewUrlCache.clear();
}

async function storageCapacityError(
  db: DbClient,
  workspaceId: string,
  sizeBytes: number
): Promise<MediaServiceError | null> {
  try {
    const planResult = await loadWorkspacePlanLimits(db as any, workspaceId);
    if (!planResult.ok) {
      // Plan lookup failing must not block the request; the database trigger
      // remains the authoritative enforcement boundary.
      return null;
    }
    const used = await getStorageBytesUsed(db as any, workspaceId, planResult.billingAccountId);
    if (used + Math.max(0, sizeBytes) > planResult.limits.maxStorageBytes) {
      return { ok: false, status: 429, code: 'QUOTA_EXCEEDED', message: MESSAGES_ID.QUOTA_STORAGE_EXCEEDED };
    }
    return null;
  } catch {
    // The database trigger remains the atomic enforcement boundary.
    return null;
  }
}

function isStorageQuotaDbError(error: unknown): boolean {
  const code = (error as any)?.code;
  const message = String((error as any)?.message ?? '');
  return code === 'PT429' || message.toLowerCase().includes('storage limit exceeded');
}

const MediaCursorSchema = z.object({
  created_at: z.string().datetime({ offset: true }),
  id: z.string().uuid(),
});

function sanitizeFilename(filename: string): string {
  const base = filename.split(/[/\\]/).pop() ?? 'upload';
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100);
  return cleaned || 'upload';
}

async function signPreviewUrl(
  env: Env,
  row: { id: string; object_key: string; content_type: string }
): Promise<string | null> {
  const now = Date.now();
  const cached = previewUrlCache.get(row.object_key);
  if (cached && cached.expiresAt > now) {
    return cached.url;
  }
  if (cached) {
    previewUrlCache.delete(row.object_key);
  }

  try {
    const url = await createPresignedGetUrl(
      {
        endpoint: env.TIGRIS_ENDPOINT,
        region: env.TIGRIS_REGION,
        accessKeyId: env.TIGRIS_ACCESS_KEY_ID,
        secretAccessKey: env.TIGRIS_SECRET_ACCESS_KEY,
        bucket: env.TIGRIS_BUCKET,
        objectKey: row.object_key,
        contentType: row.content_type,
      },
      PREVIEW_PRESIGN_EXPIRES_SECONDS,
      { responseCacheControl: 'private, max-age=600' }
    );

    if (previewUrlCache.size >= PREVIEW_URL_CACHE_MAX) {
      for (const [key, entry] of previewUrlCache) {
        if (entry.expiresAt <= now) previewUrlCache.delete(key);
        if (previewUrlCache.size < PREVIEW_URL_CACHE_MAX) break;
      }
      const oldest = previewUrlCache.keys().next().value;
      if (oldest && previewUrlCache.size >= PREVIEW_URL_CACHE_MAX) previewUrlCache.delete(oldest);
    }
    previewUrlCache.set(row.object_key, { url, expiresAt: now + PREVIEW_URL_CACHE_TTL_MS });
    return url;
  } catch {
    // preview is best-effort; metadata remains useful
    console.warn('media preview presign failed', { id: row.id });
    return null;
  }
}

export type ListWorkspaceMediaResult =
  | { ok: true; items: any[]; nextCursor: string | null }
  | MediaServiceError;

export async function listWorkspaceMedia(params: {
  db: DbClient;
  env: Env;
  workspaceId: string;
  limit?: number;
  cursor?: string | null;
  status?: string | null;
}): Promise<ListWorkspaceMediaResult> {
  const { db, env, workspaceId } = params;
  const rawLimit = params.limit ?? DEFAULT_MEDIA_LIMIT;
  const limit = Number.isFinite(rawLimit)
    ? Math.min(Math.max(1, Math.trunc(rawLimit)), MAX_MEDIA_LIMIT)
    : DEFAULT_MEDIA_LIMIT;

  const cursorParam = params.cursor ?? null;
  const cursor = cursorParam ? decodeCursor(cursorParam, MediaCursorSchema) : null;
  if (cursorParam && !cursor) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: MESSAGES_ID.INVALID_INPUT,
    };
  }

  let query = db
    .from('media_assets')
    .select(MEDIA_SELECT)
    .eq('workspace_id', workspaceId)
    .neq('status', 'deleted')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit + 1);

  if (cursor) {
    query = query.or(
      `created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`
    );
  }

  const statusFilter = params.status ?? null;
  if (statusFilter) {
    const statuses = statusFilter
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (
      statuses.length === 0 ||
      statuses.length > 2 ||
      statuses.some((s) => !VALID_MEDIA_STATUSES.has(s))
    ) {
      return {
        ok: false,
        status: 400,
        code: 'VALIDATION_ERROR',
        message: MESSAGES_ID.INVALID_INPUT,
      };
    }
    query =
      statuses.length === 1
        ? query.eq('status', statuses[0] as any)
        : query.in('status', statuses as any);
  }

  const { data, error } = await query;
  if (error) {
    console.error('listWorkspaceMedia failed:', error);
    return {
      ok: false,
      status: 500,
      code: 'INTERNAL_ERROR',
      message: MESSAGES_ID.INTERNAL_ERROR,
    };
  }

  const rows = (data ?? []) as any[];
  const hasMore = rows.length > limit;
  const sliced = hasMore ? rows.slice(0, limit) : rows;
  const last = sliced[sliced.length - 1];
  const nextCursor =
    hasMore && last?.created_at && last?.id
      ? encodeCursor({ created_at: last.created_at, id: last.id })
      : null;

  const items = await Promise.all(
    sliced.map(async (row) => ({
      ...row,
      previewUrl: await signPreviewUrl(env, row),
    }))
  );

  return { ok: true, items, nextCursor };
}

export type GetWorkspaceMediaResult =
  | { ok: true; asset: any }
  | MediaServiceError;

export async function getWorkspaceMedia(params: {
  db: DbClient;
  env: Env;
  workspaceId: string;
  mediaId: string;
}): Promise<GetWorkspaceMediaResult> {
  const { db, env, workspaceId, mediaId } = params;
  const { data, error } = await db
    .from('media_assets')
    .select(MEDIA_SELECT)
    .eq('id', mediaId)
    .eq('workspace_id', workspaceId)
    .neq('status', 'deleted')
    .maybeSingle();

  if (error) {
    return {
      ok: false,
      status: 500,
      code: 'INTERNAL_ERROR',
      message: MESSAGES_ID.INTERNAL_ERROR,
    };
  }
  if (!data) {
    return {
      ok: false,
      status: 404,
      code: 'NOT_FOUND',
      message: 'Media tidak ditemukan.',
    };
  }

  const previewUrl = await signPreviewUrl(env, data as any);
  return { ok: true, asset: { ...data, previewUrl } };
}

export type PresignWorkspaceUploadResult =
  | {
      ok: true;
      asset: any;
      uploadUrl: string;
      publicUrl: string;
      expiresIn: number;
    }
  | MediaServiceError;

export async function presignWorkspaceUpload(params: {
  db: DbClient;
  env: Env;
  workspaceId: string;
  userId: string;
  input: unknown;
}): Promise<PresignWorkspaceUploadResult> {
  const { db, env, workspaceId, userId, input } = params;
  const parsed = PresignUploadSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT,
    };
  }

  // Check pending upload quota
  const { count: pendingCount, error: pendingError } = await db
    .from('media_assets')
    .select('id', { count: 'exact', head: true })
    .eq('workspace_id', workspaceId)
    .eq('status', 'pending');

  if (pendingError) {
    return {
      ok: false,
      status: 500,
      code: 'INTERNAL_ERROR',
      message: MESSAGES_ID.INTERNAL_ERROR,
    };
  }
  if ((pendingCount ?? 0) >= FREE_TIER_QUOTAS.maxUploadsPending) {
    return {
      ok: false,
      status: 429,
      code: 'QUOTA_EXCEEDED',
      message: MESSAGES_ID.QUOTA_UPLOADS_EXCEEDED,
    };
  }

  const { filename, contentType, sizeBytes } = parsed.data;
  const capacityError = await storageCapacityError(db, workspaceId, sizeBytes);
  if (capacityError) return capacityError;
  const objectKey = `uploads/${userId}/${crypto.randomUUID()}-${sanitizeFilename(filename)}`;

  const { data: asset, error: insertError } = await db
    .from('media_assets')
    .insert({
      user_id: userId,
      workspace_id: workspaceId,
      object_key: objectKey,
      content_type: contentType,
      size_bytes: sizeBytes,
      status: 'pending',
    })
    .select('id, user_id, object_key, content_type, size_bytes, status, created_at')
    .single();

  if (insertError || !asset) {
    if (isStorageQuotaDbError(insertError)) {
      return {
        ok: false,
        status: 429,
        code: 'QUOTA_EXCEEDED',
        message: MESSAGES_ID.QUOTA_STORAGE_EXCEEDED,
      };
    }
    return {
      ok: false,
      status: 500,
      code: 'INTERNAL_ERROR',
      message: MESSAGES_ID.INTERNAL_ERROR,
    };
  }

  let uploadUrl: string;
  try {
    uploadUrl = await createPresignedPutUrl({
      endpoint: env.TIGRIS_ENDPOINT,
      region: env.TIGRIS_REGION,
      accessKeyId: env.TIGRIS_ACCESS_KEY_ID,
      secretAccessKey: env.TIGRIS_SECRET_ACCESS_KEY,
      bucket: env.TIGRIS_BUCKET,
      objectKey,
      contentType,
      expiresIn: PRESIGN_EXPIRES_SECONDS,
    });
  } catch (err) {
    console.error('Failed to presign upload:', err);
    // Remove only the row we just created so a failed presign does not consume
    // the pending-upload quota.
    const { error: cleanupError } = await db
      .from('media_assets')
      .delete()
      .eq('id', asset.id)
      .eq('workspace_id', workspaceId);
    if (cleanupError) {
      console.error('Failed to clean up pending media asset after presign failure:', cleanupError);
    }
    return {
      ok: false,
      status: 500,
      code: 'INTERNAL_ERROR',
      message: MESSAGES_ID.INTERNAL_ERROR,
    };
  }

  const publicBase = (env.MEDIA_PUBLIC_BASE_URL ?? 'https://media.postinger.id').replace(
    /\/$/,
    ''
  );

  return {
    ok: true,
    asset,
    uploadUrl,
    publicUrl: `${publicBase}/${objectKey}`,
    expiresIn: PRESIGN_EXPIRES_SECONDS,
  };
}

export type DeleteWorkspaceMediaResult =
  | { ok: true; id: string }
  | MediaServiceError;

export async function deleteWorkspaceMedia(params: {
  db: DbClient;
  env: Env;
  workspaceId: string;
  mediaId: string;
}): Promise<DeleteWorkspaceMediaResult> {
  const { db, env, workspaceId, mediaId } = params;

  const { data: asset, error: findError } = await db
    .from('media_assets')
    .select('id, object_key, status')
    .eq('id', mediaId)
    .eq('workspace_id', workspaceId)
    .maybeSingle();

  if (findError) {
    return {
      ok: false,
      status: 500,
      code: 'INTERNAL_ERROR',
      message: MESSAGES_ID.INTERNAL_ERROR,
    };
  }
  if (!asset) {
    return {
      ok: false,
      status: 404,
      code: 'NOT_FOUND',
      message: 'Media tidak ditemukan.',
    };
  }
  if (!['pending', 'deleting'].includes((asset as any).status)) {
    return {
      ok: false,
      status: 409,
      code: 'INVALID_STATE',
      message: 'Hanya media yang belum dipakai yang bisa dihapus.',
    };
  }

  // Claim the asset before touching storage. Attach operations only accept
  // pending assets, while deleting assets continue to count against quota.
  const { data: claimed, error: claimError } = await db
    .from('media_assets')
    .update({ status: 'deleting' })
    .eq('id', mediaId)
    .eq('workspace_id', workspaceId)
    .in('status', ['pending', 'deleting'])
    .select('id, object_key')
    .maybeSingle();

  if (claimError) {
    return {
      ok: false,
      status: 500,
      code: 'INTERNAL_ERROR',
      message: MESSAGES_ID.INTERNAL_ERROR,
    };
  }
  if (!claimed) {
    return {
      ok: false,
      status: 409,
      code: 'INVALID_STATE',
      message: 'Media tidak bisa dihapus.',
    };
  }

  try {
    await deleteTigrisObject({
      accessKeyId: env.TIGRIS_ACCESS_KEY_ID,
      secretAccessKey: env.TIGRIS_SECRET_ACCESS_KEY,
      bucket: env.TIGRIS_BUCKET,
      endpoint: env.TIGRIS_ENDPOINT,
      region: env.TIGRIS_REGION,
      objectKey: (claimed as any).object_key,
    });
  } catch {
    console.warn('media object cleanup failed; reservation retained for retry', { id: mediaId });
    return {
      ok: false,
      status: 502,
      code: 'INTERNAL_ERROR',
      message: 'Penyimpanan media sementara tidak dapat dihapus. Kuota tetap ditahan dan penghapusan dapat dicoba kembali.',
    };
  }

  const { data: deleted, error: deleteError } = await db
    .from('media_assets')
    .delete()
    .eq('id', mediaId)
    .eq('workspace_id', workspaceId)
    .eq('status', 'deleting')
    .select('id')
    .maybeSingle();
  if (deleteError || !deleted) {
    return {
      ok: false,
      status: 500,
      code: 'INTERNAL_ERROR',
      message: MESSAGES_ID.INTERNAL_ERROR,
    };
  }

  return { ok: true, id: mediaId };
}

function isPrivateOrLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '::1' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  if (/^(fc|fd)[0-9a-f]{2}:/i.test(host) || /^fe80:/i.test(host)) return true;
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4) return false;
  const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export function isSafePublicHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (!parsed.hostname || isPrivateOrLocalHost(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

function filenameFromUrl(rawUrl: string, contentType: string): string {
  try {
    const parsed = new URL(rawUrl);
    const seg = parsed.pathname.split('/').filter(Boolean).pop() ?? '';
    if (seg && seg.includes('.')) return sanitizeFilename(seg);
  } catch {
    // ignore
  }
  const ext = contentType.split('/')[1]?.replace('quicktime', 'mov') || 'bin';
  return `imported.${ext}`;
}

async function readResponseBytesWithLimit(res: Response, maxBytes: number): Promise<Uint8Array | null> {
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.byteLength > maxBytes ? null : buf;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

export type ImportMediaFromUrlResult =
  | {
      ok: true;
      asset: {
        id: string;
        user_id: string;
        object_key: string;
        content_type: string;
        size_bytes: number;
        status: string;
        created_at: string;
        preview_url: string | null;
      };
    }
  | MediaServiceError;

export async function importWorkspaceMediaFromUrl(params: {
  db: DbClient;
  env: Env;
  workspaceId: string;
  userId: string;
  input: unknown;
  skipPendingQuota?: boolean;
}): Promise<ImportMediaFromUrlResult> {
  const { db, env, workspaceId, userId, input, skipPendingQuota } = params;
  const parsed = UploadFromUrlSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_MEDIA_URL,
    };
  }

  const targetUrl = parsed.data.url;
  if (!isSafePublicHttpsUrl(targetUrl)) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: MESSAGES_ID.INVALID_MEDIA_URL,
    };
  }

  if (!skipPendingQuota) {
    const { count: pendingCount, error: pendingError } = await db
      .from('media_assets')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId)
      .eq('status', 'pending');

    if (pendingError) {
      return { ok: false, status: 500, code: 'INTERNAL_ERROR', message: MESSAGES_ID.INTERNAL_ERROR };
    }
    if ((pendingCount ?? 0) >= FREE_TIER_QUOTAS.maxUploadsPending) {
      return {
        ok: false,
        status: 429,
        code: 'QUOTA_EXCEEDED',
        message: MESSAGES_ID.QUOTA_UPLOADS_EXCEEDED,
      };
    }
  }

  let remoteRes: Response;
  try {
    remoteRes = await fetch(targetUrl, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Gagal mengunduh media dari tautan tersebut.',
    };
  }

  if (!remoteRes.ok) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: `Tautan media mengembalikan status ${remoteRes.status}.`,
    };
  }

  const contentType = (remoteRes.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  const declaredSize = Number(remoteRes.headers.get('content-length') ?? '0');
  if (Number.isFinite(declaredSize) && declaredSize > FREE_TIER_QUOTAS.maxVideoBytes) {
    if (remoteRes.body) await remoteRes.body.cancel().catch(() => undefined);
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: MESSAGES_ID.FILE_TOO_LARGE_VIDEO,
    };
  }

  const bytes = await readResponseBytesWithLimit(remoteRes, FREE_TIER_QUOTAS.maxVideoBytes);
  if (!bytes) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: MESSAGES_ID.FILE_TOO_LARGE_VIDEO,
    };
  }

  const fileError = validateMediaFile({ contentType, sizeBytes: bytes.byteLength });
  if (fileError) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: fileError,
    };
  }

  const filename = filenameFromUrl(targetUrl, contentType);
  const importCapacityError = await storageCapacityError(db, workspaceId, bytes.byteLength);
  if (importCapacityError) return importCapacityError;
  const objectKey = `uploads/${userId}/${crypto.randomUUID()}-${filename}`;

  try {
    await putTigrisObject({
      endpoint: env.TIGRIS_ENDPOINT,
      region: env.TIGRIS_REGION,
      accessKeyId: env.TIGRIS_ACCESS_KEY_ID,
      secretAccessKey: env.TIGRIS_SECRET_ACCESS_KEY,
      bucket: env.TIGRIS_BUCKET,
      objectKey,
      contentType,
      body: bytes,
    });
  } catch (err) {
    console.error('Failed to store URL-imported media in Tigris:', err);
    return { ok: false, status: 500, code: 'INTERNAL_ERROR', message: MESSAGES_ID.INTERNAL_ERROR };
  }

  const { data: asset, error: insertError } = await db
    .from('media_assets')
    .insert({
      user_id: userId,
      workspace_id: workspaceId,
      object_key: objectKey,
      content_type: contentType,
      size_bytes: bytes.byteLength,
      status: 'pending',
    })
    .select('id, user_id, object_key, content_type, size_bytes, status, created_at')
    .single();

  if (insertError || !asset) {
    await deleteTigrisObject({
      endpoint: env.TIGRIS_ENDPOINT,
      region: env.TIGRIS_REGION,
      accessKeyId: env.TIGRIS_ACCESS_KEY_ID,
      secretAccessKey: env.TIGRIS_SECRET_ACCESS_KEY,
      bucket: env.TIGRIS_BUCKET,
      objectKey,
    }).catch(() => undefined);
    if (isStorageQuotaDbError(insertError)) {
      return { ok: false, status: 429, code: 'QUOTA_EXCEEDED', message: MESSAGES_ID.QUOTA_STORAGE_EXCEEDED };
    }
    return { ok: false, status: 500, code: 'INTERNAL_ERROR', message: MESSAGES_ID.INTERNAL_ERROR };
  }

  const preview_url = await signPreviewUrl(env, {
    id: asset.id,
    object_key: asset.object_key,
    content_type: asset.content_type,
  });

  return { ok: true, asset: { ...asset, preview_url } };
}
