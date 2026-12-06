import { z } from 'zod';
import {
  MESSAGES_ID,
  MediaMetadataSchema,
  PlatformOptionsSchema,
  validateMediaMetadata,
  validatePlatformOptionsForPost,
  type Platform,
} from '@postinger/shared';
import { createSupabaseAdmin } from '@postinger/db';
import { dispatchInBackground } from '../lib/background';
import { decryptToken } from '../lib/crypto';
import { decodeCursor, encodeCursor } from '../lib/pagination';
import type { ProblemCode } from '../lib/problem-details';
import { fetchTikTokCreatorInfo, validateTikTokCreatorConstraints } from '../lib/tiktok-creator-info';
import { runScheduledPublisher } from '../cron/publisher';
import type { Env } from '../types';

type DbClient = {
  from: (table: string) => any;
};

export type PostServiceError = {
  ok: false;
  status: number;
  code: ProblemCode;
  message: string;
};

const DEFAULT_PAGE_LIMIT = 20;
const MAX_PAGE_LIMIT = 50;
const VALID_POST_STATUSES = new Set([
  'scheduled',
  'processing',
  'published',
  'partial_failed',
  'failed',
  'cancelled',
]);

const PostCursorSchema = z.object({
  scheduled_at: z.string().datetime({ offset: true }),
  id: z.string().uuid(),
});

const IsoDateTimeSchema = z.string().datetime({ offset: true });

const UpdatePostSchema = z.object({
  caption: z.string().max(2200).optional(),
  scheduledAt: z
    .string()
    .datetime({ offset: true, message: MESSAGES_ID.INVALID_SCHEDULED_AT })
    .optional(),
  platformOptions: PlatformOptionsSchema.optional(),
  mediaMetadata: MediaMetadataSchema.optional(),
});

const POST_SELECT = `id, user_id, caption, media_asset_ids, scheduled_at, status, locked_at, created_at, updated_at,
  post_targets (id, post_id, social_account_id, platform, status, attempts, next_retry_at, external_post_id, last_error, published_at,
    post_target_analytics (views, impressions, reach, likes, comments, shares, saves, sync_status, fetched_at),
    social_accounts (id, platform, platform_account_id, account_name, avatar_url, status))`;

export type ListWorkspacePostsResult =
  | { ok: true; items: any[]; nextCursor: string | null }
  | PostServiceError;

export async function listWorkspacePosts(params: {
  db: DbClient;
  workspaceId: string;
  limit?: number;
  cursor?: string | null;
  from?: string | null;
  to?: string | null;
  status?: string | null;
  paginateRange?: boolean;
}): Promise<ListWorkspacePostsResult> {
  const { db, workspaceId, paginateRange = false } = params;
  const rawLimit = params.limit ?? DEFAULT_PAGE_LIMIT;
  const limit = Number.isFinite(rawLimit)
    ? Math.min(Math.max(1, Math.trunc(rawLimit)), MAX_PAGE_LIMIT)
    : DEFAULT_PAGE_LIMIT;

  const cursorParam = params.cursor ?? null;
  const cursor = cursorParam ? decodeCursor(cursorParam, PostCursorSchema) : null;
  if (cursorParam && !cursor) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: MESSAGES_ID.INVALID_INPUT,
    };
  }

  const fromParam = params.from ?? null;
  const toParam = params.to ?? null;
  const from = fromParam ? (IsoDateTimeSchema.safeParse(fromParam).success ? fromParam : null) : null;
  const to = toParam ? (IsoDateTimeSchema.safeParse(toParam).success ? toParam : null) : null;
  if ((fromParam && !from) || (toParam && !to)) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: MESSAGES_ID.INVALID_INPUT,
    };
  }
  if (from && to && from > to) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: MESSAGES_ID.INVALID_INPUT,
    };
  }

  const useRange = Boolean(from || to);
  const shouldPaginate = !useRange || paginateRange;

  let query = db
    .from('posts')
    .select(POST_SELECT)
    .eq('workspace_id', workspaceId)
    .order('scheduled_at', { ascending: useRange })
    .order('id', { ascending: useRange })
    .limit(shouldPaginate ? limit + 1 : 200);

  if (from) query = query.gte('scheduled_at', from);
  if (to) query = query.lt('scheduled_at', to);
  if (shouldPaginate && cursor) {
    query = query.or(
      useRange
        ? `scheduled_at.gt.${cursor.scheduled_at},and(scheduled_at.eq.${cursor.scheduled_at},id.gt.${cursor.id})`
        : `scheduled_at.lt.${cursor.scheduled_at},and(scheduled_at.eq.${cursor.scheduled_at},id.lt.${cursor.id})`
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
      statuses.length > 6 ||
      statuses.some((s) => !VALID_POST_STATUSES.has(s))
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
    console.error('listWorkspacePosts query failed:', error);
    return {
      ok: false,
      status: 500,
      code: 'INTERNAL_ERROR',
      message: MESSAGES_ID.INTERNAL_ERROR,
    };
  }

  const rows = data ?? [];
  if (!shouldPaginate) {
    return { ok: true, items: rows, nextCursor: null };
  }

  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items[items.length - 1] as any;
  const nextCursor =
    hasMore && last?.scheduled_at && last?.id
      ? encodeCursor({ scheduled_at: last.scheduled_at, id: last.id })
      : null;

  return { ok: true, items, nextCursor };
}

export type GetWorkspacePostResult =
  | { ok: true; post: any }
  | PostServiceError;

export async function getWorkspacePost(params: {
  db: DbClient;
  workspaceId: string;
  postId: string;
}): Promise<GetWorkspacePostResult> {
  const { db, workspaceId, postId } = params;
  const { data, error } = await db
    .from('posts')
    .select(POST_SELECT)
    .eq('id', postId)
    .eq('workspace_id', workspaceId)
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
      message: 'Post not found.',
    };
  }

  return { ok: true, post: data };
}

export type UpdateWorkspacePostResult =
  | { ok: true; post: any }
  | PostServiceError;

export async function updateWorkspacePost(params: {
  db: DbClient;
  adminDb?: DbClient;
  env?: Env;
  workspaceId: string;
  postId: string;
  input: unknown;
}): Promise<UpdateWorkspacePostResult> {
  const { db, env, workspaceId, postId, input } = params;
  const parsed = UpdatePostSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT,
    };
  }

  const { data: existing, error: findError } = await db
    .from('posts')
    .select('id, status, scheduled_at, caption, media_asset_ids')
    .eq('id', postId)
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
  if (!existing) {
    return {
      ok: false,
      status: 404,
      code: 'NOT_FOUND',
      message: MESSAGES_ID.INVALID_INPUT,
    };
  }
  if (existing.status !== 'scheduled') {
    return {
      ok: false,
      status: 409,
      code: 'INVALID_STATE',
      message: MESSAGES_ID.INVALID_INPUT,
    };
  }

  const { data: targets, error: targetsError } = await db
    .from('post_targets')
    .select('id, social_account_id, platform, platform_options')
    .eq('post_id', postId)
    .eq('workspace_id', workspaceId);
  if (targetsError) {
    return {
      ok: false,
      status: 500,
      code: 'INTERNAL_ERROR',
      message: MESSAGES_ID.INTERNAL_ERROR,
    };
  }

  const targetList = (targets ?? []) as any[];
  const platforms = targetList.map((t) => t.platform as Platform);

  if (parsed.data.platformOptions) {
    for (const key of Object.keys(parsed.data.platformOptions as Record<string, unknown>)) {
      if (!platforms.includes(key as Platform)) {
        return {
          ok: false,
          status: 400,
          code: 'VALIDATION_ERROR',
          message: MESSAGES_ID.INVALID_INPUT,
        };
      }
    }
  }

  // Merge platform options: per-target existing options overridden by patch payload per platform.
  const mergedPlatformOptions: Record<string, any> = {};
  for (const t of targetList) {
    mergedPlatformOptions[t.platform] = {
      ...(t.platform_options ?? {}),
      ...(((parsed.data.platformOptions as any) ?? {})[t.platform] ?? {}),
    };
  }

  const nextCaption = parsed.data.caption ?? (existing as any).caption ?? '';
  const captionErr = validatePlatformOptionsForPost(nextCaption, platforms, mergedPlatformOptions as any);
  if (captionErr) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: captionErr,
    };
  }

  if (parsed.data.mediaMetadata) {
    const mediaIds = Array.isArray((existing as any).media_asset_ids) ? (existing as any).media_asset_ids : [];
    if (mediaIds.length > 0) {
      const { data: assetRaw } = await db
        .from('media_assets')
        .select('content_type, size_bytes')
        .eq('id', mediaIds[0])
        .eq('workspace_id', workspaceId)
        .maybeSingle();
      const asset = Array.isArray(assetRaw) ? assetRaw[0] : assetRaw;
      if (asset) {
        const metaErr = validateMediaMetadata(platforms, {
          contentType: (asset as any).content_type,
          sizeBytes: Number((asset as any).size_bytes ?? 0),
          width: parsed.data.mediaMetadata.width,
          height: parsed.data.mediaMetadata.height,
          durationSeconds: parsed.data.mediaMetadata.durationSeconds,
        });
        if (metaErr) {
          return {
            ok: false,
            status: 400,
            code: 'VALIDATION_ERROR',
            message: metaErr,
          };
        }
      }
    }
  }

  if (platforms.includes('tiktok') && (parsed.data.platformOptions?.tiktok || parsed.data.mediaMetadata)) {
    const tokenKey = env?.TOKEN_ENCRYPTION_KEY;
    if (!tokenKey) {
      return {
        ok: false,
        status: 500,
        code: 'INTERNAL_ERROR',
        message: MESSAGES_ID.INTERNAL_ERROR,
      };
    }
    const tiktokTargetIds = [
      ...new Set(
        targetList
          .filter((t) => t.platform === 'tiktok' && t.social_account_id)
          .map((t) => t.social_account_id)
      ),
    ];
    if (tiktokTargetIds.length > 0) {
      const adminDb =
        params.adminDb ??
        (env ? createSupabaseAdmin(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY) : db);
      const { data: ttAccounts, error: ttAccErr } = await adminDb
        .from('social_accounts')
        .select('id, encrypted_access_token')
        .eq('workspace_id', workspaceId)
        .in('id', tiktokTargetIds);
      if (ttAccErr) {
        return {
          ok: false,
          status: 500,
          code: 'INTERNAL_ERROR',
          message: MESSAGES_ID.INTERNAL_ERROR,
        };
      }
      for (const account of (ttAccounts ?? []) as any[]) {
        if (!account.encrypted_access_token) {
          return {
            ok: false,
            status: 400,
            code: 'VALIDATION_ERROR',
            message: MESSAGES_ID.OAUTH_FAILED,
          };
        }
        let creator;
        try {
          const token = await decryptToken(account.encrypted_access_token, tokenKey);
          creator = await fetchTikTokCreatorInfo(token);
        } catch {
          return {
            ok: false,
            status: 502,
            code: 'INTERNAL_ERROR',
            message: MESSAGES_ID.OAUTH_FAILED,
          };
        }
        const constraintErr = validateTikTokCreatorConstraints(
          mergedPlatformOptions.tiktok ?? {},
          creator,
          parsed.data.mediaMetadata?.durationSeconds
        );
        if (constraintErr) {
          return {
            ok: false,
            status: 400,
            code: 'VALIDATION_ERROR',
            message: constraintErr,
          };
        }
      }
    }
  }

  const originalPost = {
    caption: (existing as any).caption as string,
    scheduled_at: (existing as any).scheduled_at as string,
  };

  const update: { caption?: string; scheduled_at?: string; updated_at: string } = {
    updated_at: new Date().toISOString(),
  };
  if (parsed.data.caption !== undefined) update.caption = parsed.data.caption;
  if (parsed.data.scheduledAt !== undefined) update.scheduled_at = parsed.data.scheduledAt;

  const { data, error } = await db
    .from('posts')
    .update(update)
    .eq('id', postId)
    .eq('workspace_id', workspaceId)
    .select('id, caption, scheduled_at, status, updated_at')
    .single();

  if (error || !data) {
    return {
      ok: false,
      status: 500,
      code: 'INTERNAL_ERROR',
      message: MESSAGES_ID.INTERNAL_ERROR,
    };
  }

  // If platform options were patched, update per-target options.
  // No transaction/RPC available: use narrow compensating rollback on failure.
  if (parsed.data.platformOptions) {
    const updatedTargets: Array<{ id?: string; platform: Platform; originalOptions: Record<string, unknown> }> = [];
    for (const t of targetList) {
      const patchOpts = ((parsed.data.platformOptions as any) ?? {})[t.platform];
      if (patchOpts && typeof patchOpts === 'object') {
        const originalOptions = (t.platform_options ?? {}) as Record<string, unknown>;
        const merged = { ...originalOptions, ...patchOpts };
        let updateQuery = db
          .from('post_targets')
          .update({ platform_options: merged })
          .eq('post_id', postId)
          .eq('workspace_id', workspaceId);
        updateQuery = t.id ? updateQuery.eq('id', t.id) : updateQuery.eq('platform', t.platform);
        const { error: targetUpdateError } = await updateQuery;
        if (targetUpdateError) {
          console.error('posts.patch target options update failed:', {
            postId,
            platform: t.platform,
            code: (targetUpdateError as any).code,
            message: (targetUpdateError as any).message,
          });
          // Compensating rollback: restore already-updated targets and post row.
          for (const prev of updatedTargets) {
            let rbQuery = db
              .from('post_targets')
              .update({ platform_options: prev.originalOptions })
              .eq('post_id', postId)
              .eq('workspace_id', workspaceId);
            rbQuery = prev.id ? rbQuery.eq('id', prev.id) : rbQuery.eq('platform', prev.platform);
            const { error: rbTargetErr } = await rbQuery;
            if (rbTargetErr) {
              console.error('posts.patch rollback target failed:', {
                postId,
                platform: prev.platform,
                code: (rbTargetErr as any).code,
                message: (rbTargetErr as any).message,
              });
            }
          }
          const { error: rbPostErr } = await db
            .from('posts')
            .update({
              caption: originalPost.caption,
              scheduled_at: originalPost.scheduled_at,
              updated_at: new Date().toISOString(),
            })
            .eq('id', postId)
            .eq('workspace_id', workspaceId);
          if (rbPostErr) {
            console.error('posts.patch rollback post failed:', {
              postId,
              code: (rbPostErr as any).code,
              message: (rbPostErr as any).message,
            });
          }
          return {
            ok: false,
            status: 500,
            code: 'INTERNAL_ERROR',
            message: MESSAGES_ID.INTERNAL_ERROR,
          };
        }
        updatedTargets.push({ id: t.id, platform: t.platform, originalOptions });
      }
    }
  }

  return { ok: true, post: data };
}

export type CancelWorkspacePostResult =
  | { ok: true; id: string }
  | PostServiceError;

export async function cancelWorkspacePost(params: {
  db: DbClient;
  workspaceId: string;
  postId: string;
}): Promise<CancelWorkspacePostResult> {
  const { db, workspaceId, postId } = params;

  const { data: post, error: findError } = await db
    .from('posts')
    .select('id, status, finalized_at')
    .eq('id', postId)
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
  if (!post) {
    return {
      ok: false,
      status: 404,
      code: 'NOT_FOUND',
      message: MESSAGES_ID.INVALID_INPUT,
    };
  }

  const { data: targets } = await db
    .from('post_targets')
    .select('id, status')
    .eq('post_id', postId)
    .eq('workspace_id', workspaceId);

  const targetList = (targets ?? []) as Array<{ id: string; status: string }>;
  const hasInFlight = targetList.some((t) => t.status === 'processing');

  if (post.status === 'published') {
    return {
      ok: false,
      status: 409,
      code: 'INVALID_STATE',
      message: MESSAGES_ID.POST_NOT_CANCELLABLE,
    };
  }
  if (post.status === 'processing' && hasInFlight) {
    return {
      ok: false,
      status: 409,
      code: 'INVALID_STATE',
      message: MESSAGES_ID.POST_IN_PROGRESS,
    };
  }
  if (post.status === 'cancelled') {
    return {
      ok: false,
      status: 409,
      code: 'INVALID_STATE',
      message: MESSAGES_ID.POST_NOT_CANCELLABLE,
    };
  }

  const now = new Date().toISOString();
  const { error: postErr } = await db
    .from('posts')
    .update({
      status: 'cancelled',
      finalized_at: post.finalized_at ?? now,
      updated_at: now,
    })
    .eq('id', postId)
    .eq('workspace_id', workspaceId);

  if (postErr) {
    return {
      ok: false,
      status: 500,
      code: 'INTERNAL_ERROR',
      message: MESSAGES_ID.INTERNAL_ERROR,
    };
  }

  // Cancel non-published targets only
  const nonPublished = targetList
    .filter((t) => t.status !== 'published')
    .map((t) => t.id);
  if (nonPublished.length > 0) {
    await db
      .from('post_targets')
      .update({ status: 'cancelled', updated_at: now })
      .in('id', nonPublished);
  }

  return { ok: true, id: postId };
}

export type PublishWorkspacePostNowResult =
  | { ok: true; post: any; dispatch: 'immediate' | 'fallback' }
  | PostServiceError;

export async function publishWorkspacePostNow(params: {
  db: DbClient;
  env: Env;
  workspaceId: string;
  postId: string;
  getExecutionCtx: () => { waitUntil: (promise: Promise<unknown>) => void } | undefined;
}): Promise<PublishWorkspacePostNowResult> {
  const { db, env, workspaceId, postId, getExecutionCtx } = params;

  const { data: existing, error: findError } = await db
    .from('posts')
    .select('id, status')
    .eq('id', postId)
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
  if (!existing) {
    return {
      ok: false,
      status: 404,
      code: 'NOT_FOUND',
      message: MESSAGES_ID.INVALID_INPUT,
    };
  }
  if (existing.status !== 'scheduled') {
    return {
      ok: false,
      status: 409,
      code: 'INVALID_STATE',
      message: 'Only scheduled posts can be published immediately.',
    };
  }

  const now = new Date().toISOString();
  const { data: updated, error: updateError } = await db
    .from('posts')
    .update({ scheduled_at: now, updated_at: now })
    .eq('id', postId)
    .eq('workspace_id', workspaceId)
    .eq('status', 'scheduled')
    .select('id, caption, scheduled_at, status, updated_at')
    .maybeSingle();

  if (updateError) {
    return {
      ok: false,
      status: 500,
      code: 'INTERNAL_ERROR',
      message: MESSAGES_ID.INTERNAL_ERROR,
    };
  }
  if (!updated) {
    return {
      ok: false,
      status: 409,
      code: 'INVALID_STATE',
      message: 'Only scheduled posts can be published immediately.',
    };
  }

  const dispatch: 'immediate' | 'fallback' = dispatchInBackground(
    getExecutionCtx,
    () => runScheduledPublisher(env)
  )
    ? 'immediate'
    : 'fallback';

  return { ok: true, post: updated, dispatch };
}
