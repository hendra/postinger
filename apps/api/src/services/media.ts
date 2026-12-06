import { z } from 'zod';
import { FREE_TIER_QUOTAS, MESSAGES_ID, PresignUploadSchema } from '@postinger/shared';
import { decodeCursor, encodeCursor } from '../lib/pagination';
import type { ProblemCode } from '../lib/problem-details';
import {
  createPresignedGetUrl,
  createPresignedPutUrl,
  deleteTigrisObject,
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
const MEDIA_SELECT =
  'id, user_id, object_key, content_type, size_bytes, status, attached_post_id, created_at';
const VALID_MEDIA_STATUSES = new Set(['pending', 'attached']);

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
  try {
    return await createPresignedGetUrl(
      {
        endpoint: env.TIGRIS_ENDPOINT,
        region: env.TIGRIS_REGION,
        accessKeyId: env.TIGRIS_ACCESS_KEY_ID,
        secretAccessKey: env.TIGRIS_SECRET_ACCESS_KEY,
        bucket: env.TIGRIS_BUCKET,
        objectKey: row.object_key,
        contentType: row.content_type,
      },
      PRESIGN_EXPIRES_SECONDS
    );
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
  if ((asset as any).status !== 'pending') {
    return {
      ok: false,
      status: 409,
      code: 'INVALID_STATE',
      message: 'Hanya media yang belum dipakai yang bisa dihapus.',
    };
  }

  const { data: deleted, error: delError } = await db
    .from('media_assets')
    .delete()
    .eq('id', mediaId)
    .eq('workspace_id', workspaceId)
    .eq('status', 'pending')
    .select('id, object_key')
    .maybeSingle();

  if (delError) {
    return {
      ok: false,
      status: 500,
      code: 'INTERNAL_ERROR',
      message: MESSAGES_ID.INTERNAL_ERROR,
    };
  }
  if (!deleted) {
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
      objectKey: (deleted as any).object_key,
    });
  } catch {
    console.warn('media object cleanup failed', { id: mediaId });
  }

  return { ok: true, id: mediaId };
}
