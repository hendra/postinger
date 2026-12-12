import { z } from 'zod';
import {
  ApprovePostSchema,
  MESSAGES_ID,
  POST_STATUSES,
  RejectPostSchema,
  SubmitForApprovalSchema,
  UpdateDraftSchema,
  getPlanDefinition,
  isPlatformAvailable,
  validateMediaMetadataList,
  validatePlatformOptionsForPost,
  type MediaMetadata,
  type PlanId,
  type Platform,
  type UpdateDraftInput,
} from '@postinger/shared';
import { createSupabaseAdmin } from '@postinger/db';
import { dispatchImmediatePublishing } from '../lib/background';
import { isPublishingDisabledInStaging, STAGING_PUBLISHING_DISABLED_MESSAGE } from '../lib/publishing-environment';
import { decryptToken } from '../lib/crypto';
import { decodeCursor, encodeCursor } from '../lib/pagination';
import {
  checkPublicationScheduleQuotas,
  releaseDailyPostSlot,
  releasePublicationQuotaSlots,
  reserveDailyPostSlot,
  reservePublicationQuotaSlots,
  resolveWorkspacePlanAndTimezone,
  resolveWorkspaceUsageDate,
} from '../lib/plans';
import {
  attachMediaAssets,
  rollbackAttachedMediaAssets,
  validatePendingMediaAssets,
  validatePublishablePost,
} from '../lib/post-creation';
import type { ProblemCode } from '../lib/problem-details';
import { fetchTikTokCreatorInfo, validateTikTokCreatorConstraints } from '../lib/tiktok-creator-info';
import { hasWorkspaceRole } from '../lib/workspace';
import { runScheduledPublisher } from '../cron/publisher';
import type { Env, WorkspaceRole } from '../types';

type DbClient = {
  from: (table: string) => any;
  rpc?: (...args: any[]) => any;
};

export type PostServiceError = {
  ok: false;
  status: number;
  code: ProblemCode;
  message: string;
};

const DEFAULT_PAGE_LIMIT = 20;
const MAX_PAGE_LIMIT = 50;
const VALID_POST_STATUSES = new Set<string>(POST_STATUSES);

const ScheduledPostWithUpdatedCursorSchema = z.object({
  scheduled_at: z.string().datetime({ offset: true }),
  updated_at: z.string().datetime({ offset: true }),
  id: z.string().uuid(),
});

const ScheduledPostLegacyCursorSchema = z.object({
  scheduled_at: z.string().datetime({ offset: true }),
  id: z.string().uuid(),
});

const ScheduledPostCursorSchema = z.union([
  ScheduledPostWithUpdatedCursorSchema,
  ScheduledPostLegacyCursorSchema,
]);

const UpdatedPostCursorSchema = z.object({
  updated_at: z.string().datetime({ offset: true }),
  id: z.string().uuid(),
});

const IsoDateTimeSchema = z.string().datetime({ offset: true });

const POST_SELECT = `id, user_id, caption, media_asset_ids, scheduled_at, status, platform_options, submitted_by, submitted_at, reviewed_by, reviewed_at, rejection_reason, locked_at, created_at, updated_at,
  post_targets (id, post_id, social_account_id, platform, status, attempts, next_retry_at, external_post_id, last_error, published_at, platform_options,
    post_target_analytics (views, impressions, reach, likes, comments, shares, saves, sync_status, fetched_at),
    social_accounts (id, platform, platform_account_id, account_name, avatar_url, status))`;

const POST_MUTATION_SELECT =
  'id, user_id, caption, media_asset_ids, scheduled_at, status, platform_options, submitted_by, submitted_at, reviewed_by, reviewed_at, rejection_reason, created_at, updated_at';

function serviceErr(status: number, code: ProblemCode, message: string): PostServiceError {
  return { ok: false, status, code, message };
}

function statusToProblemCode(status: number): ProblemCode {
  if (status === 400) return 'VALIDATION_ERROR';
  if (status === 401) return 'UNAUTHORIZED';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'NOT_FOUND';
  if (status === 409) return 'INVALID_STATE';
  if (status === 429) return 'RATE_LIMIT_EXCEEDED';
  return 'INTERNAL_ERROR';
}

function resolveAdminDb(params: { db: DbClient; adminDb?: DbClient; env?: Env }): DbClient {
  if (params.adminDb) return params.adminDb;
  if (params.env?.SUPABASE_URL && params.env?.SUPABASE_SERVICE_ROLE_KEY) {
    return createSupabaseAdmin(params.env.SUPABASE_URL, params.env.SUPABASE_SERVICE_ROLE_KEY);
  }
  return params.db;
}

function buildEffectivePlatformOptions(
  postPlatformOptions: unknown,
  targetList: Array<{ platform: Platform; platform_options?: unknown }>,
  platforms: Platform[]
): Record<string, unknown> {
  const postOpts =
    postPlatformOptions && typeof postPlatformOptions === 'object'
      ? (postPlatformOptions as Record<string, unknown>)
      : {};
  const merged: Record<string, unknown> = {};

  for (const platform of platforms) {
    const fromPost = postOpts[platform];
    const targetOpts = Object.assign(
      {},
      ...targetList
        .filter((t) => t.platform === platform)
        .map((t) => (t.platform_options && typeof t.platform_options === 'object' ? t.platform_options : {}))
    );
    const hasPostOpts =
      fromPost && typeof fromPost === 'object' && Object.keys(fromPost as Record<string, unknown>).length > 0;
    const hasTargetOpts = Object.keys(targetOpts).length > 0;
    if (hasPostOpts || hasTargetOpts) {
      merged[platform] = {
        ...(hasPostOpts ? (fromPost as Record<string, unknown>) : {}),
        ...targetOpts,
      };
    }
  }

  return merged;
}

function mergePatchedPlatformOptions(
  postPlatformOptions: unknown,
  targetList: Array<{ platform: Platform; platform_options?: unknown }>,
  patchPlatformOptions?: Record<string, unknown>
): Record<string, any> {
  const existingPostOpts =
    postPlatformOptions && typeof postPlatformOptions === 'object'
      ? (postPlatformOptions as Record<string, any>)
      : {};
  const merged: Record<string, any> = { ...existingPostOpts };

  for (const t of targetList) {
    if (t.platform_options && typeof t.platform_options === 'object' && Object.keys(t.platform_options).length > 0) {
      merged[t.platform] = {
        ...(merged[t.platform] ?? {}),
        ...(t.platform_options as Record<string, unknown>),
      };
    }
  }
  if (patchPlatformOptions) {
    for (const [plat, patchOpts] of Object.entries(patchPlatformOptions)) {
      if (patchOpts && typeof patchOpts === 'object') {
        merged[plat] = { ...(patchOpts as Record<string, unknown>) };
      }
    }
  }

  return merged;
}

async function syncTargetPlatformOptionsIfNeeded(params: {
  db: DbClient;
  workspaceId: string;
  postId: string;
  targetList: Array<{ id?: string; platform: Platform; platform_options?: unknown }>;
  effectivePlatformOptions: Record<string, unknown>;
}): Promise<{ ok: true } | PostServiceError> {
  const { db, workspaceId, postId, targetList, effectivePlatformOptions } = params;
  const updatedTargets: Array<{ id: string; originalOptions: Record<string, unknown> }> = [];
  const now = new Date().toISOString();

  for (const t of targetList) {
    const nextOpts = (effectivePlatformOptions[t.platform] ?? {}) as Record<string, unknown>;
    const currentOpts =
      t.platform_options && typeof t.platform_options === 'object'
        ? (t.platform_options as Record<string, unknown>)
        : {};
    if (JSON.stringify(currentOpts) !== JSON.stringify(nextOpts) && t.id) {
      const { error } = await db
        .from('post_targets')
        .update({ platform_options: nextOpts, updated_at: now })
        .eq('id', t.id)
        .eq('post_id', postId)
        .eq('workspace_id', workspaceId);
      if (error) {
        console.error('syncTargetPlatformOptionsIfNeeded update failed:', {
          postId,
          targetId: t.id,
          platform: t.platform,
          code: (error as any).code,
          message: (error as any).message,
        });
        for (const prev of updatedTargets) {
          await db
            .from('post_targets')
            .update({ platform_options: prev.originalOptions })
            .eq('id', prev.id)
            .eq('post_id', postId)
            .eq('workspace_id', workspaceId);
        }
        return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
      }
      updatedTargets.push({ id: t.id, originalOptions: currentOpts });
    }
  }

  return { ok: true };
}

type DetachedMediaSnapshot = Array<{
  id: string;
  status: string;
  attached_post_id: string | null;
}>;

async function releaseUnreferencedMediaAssets(params: {
  db: DbClient;
  adminDb?: DbClient;
  workspaceId: string;
  postId: string;
  candidateMediaIds: string[];
}): Promise<{ ok: true; snapshot: DetachedMediaSnapshot } | { ok: false }> {
  const { db, adminDb, workspaceId, postId, candidateMediaIds } = params;
  const uniqueIds = [...new Set(candidateMediaIds.filter(Boolean))];
  if (uniqueIds.length === 0) return { ok: true, snapshot: [] };

  const client = adminDb ?? db;
  const { data: currentAssets, error: assetErr } = await client
    .from('media_assets')
    .select('id, status, attached_post_id')
    .in('id', uniqueIds)
    .eq('workspace_id', workspaceId);

  if (assetErr) {
    console.error('releaseUnreferencedMediaAssets snapshot failed:', assetErr);
    return { ok: false };
  }

  const filterExpr = uniqueIds.map((id) => `media_asset_ids.cs.{${id}}`).join(',');
  const { data: otherPosts, error: refError } = await client
    .from('posts')
    .select('id, media_asset_ids')
    .eq('workspace_id', workspaceId)
    .neq('id', postId)
    .or(filterExpr);

  if (refError) {
    console.error('releaseUnreferencedMediaAssets reference check failed:', refError);
    return { ok: false };
  }

  const referencingPostByAsset = new Map<string, string>();
  for (const other of (otherPosts ?? []) as Array<{ id?: string; media_asset_ids?: string[] }>) {
    if (!other.id || other.id === postId) continue;
    for (const id of other.media_asset_ids ?? []) {
      if (!referencingPostByAsset.has(id)) {
        referencingPostByAsset.set(id, other.id);
      }
    }
  }

  const snapshot: DetachedMediaSnapshot = [];
  const toRevert: string[] = [];
  const toReassign: Array<{ id: string; nextPostId: string }> = [];

  for (const asset of (currentAssets ?? []) as Array<{
    id: string;
    status: string;
    attached_post_id: string | null;
  }>) {
    const otherPostId = referencingPostByAsset.get(asset.id);
    if (!otherPostId) {
      if (asset.status === 'attached') {
        snapshot.push({
          id: asset.id,
          status: asset.status,
          attached_post_id: asset.attached_post_id ?? null,
        });
        toRevert.push(asset.id);
      }
    } else if (asset.attached_post_id === postId) {
      snapshot.push({
        id: asset.id,
        status: asset.status,
        attached_post_id: asset.attached_post_id,
      });
      toReassign.push({ id: asset.id, nextPostId: otherPostId });
    }
  }

  if (toRevert.length > 0) {
    const { error: revertError } = await client
      .from('media_assets')
      .update({ status: 'pending', attached_post_id: null })
      .in('id', toRevert)
      .eq('workspace_id', workspaceId)
      .eq('status', 'attached');

    if (revertError) {
      console.error('releaseUnreferencedMediaAssets revert failed:', revertError);
      return { ok: false };
    }
  }

  for (const item of toReassign) {
    const { error: reassignErr } = await client
      .from('media_assets')
      .update({ attached_post_id: item.nextPostId })
      .eq('id', item.id)
      .eq('workspace_id', workspaceId);
    if (reassignErr) {
      // Fallback: clear attached_post_id while keeping status='attached' if target post already holds the unique slot.
      const { error: clearErr } = await client
        .from('media_assets')
        .update({ attached_post_id: null })
        .eq('id', item.id)
        .eq('workspace_id', workspaceId);
      if (clearErr) {
        console.error('releaseUnreferencedMediaAssets reassign clear failed:', clearErr);
        return { ok: false };
      }
    }
  }

  return { ok: true, snapshot };
}

async function restoreDetachedMediaAssets(params: {
  adminDb: DbClient;
  workspaceId: string;
  snapshot: DetachedMediaSnapshot;
}): Promise<void> {
  const { adminDb, workspaceId, snapshot } = params;
  for (const prev of snapshot) {
    await adminDb
      .from('media_assets')
      .update({ status: prev.status, attached_post_id: prev.attached_post_id })
      .eq('id', prev.id)
      .eq('workspace_id', workspaceId);
  }
}

async function applyMediaDiff(params: {
  db: DbClient;
  adminDb: DbClient;
  workspaceId: string;
  postId: string;
  existingMediaIds: string[];
  nextMediaIds: string[];
}): Promise<{ ok: true; rollback: () => Promise<void> } | PostServiceError> {
  const { db, adminDb, workspaceId, postId, existingMediaIds, nextMediaIds } = params;
  const addedMediaIds = nextMediaIds.filter((id) => !existingMediaIds.includes(id));
  const removedMediaIds = existingMediaIds.filter((id) => !nextMediaIds.includes(id));

  // Release removed media assets BEFORE attaching new ones so unique partial index
  // idx_media_assets_attached_post on (attached_post_id) is freed cleanly.
  let detachedSnapshot: DetachedMediaSnapshot = [];
  if (removedMediaIds.length > 0) {
    const detachRes = await releaseUnreferencedMediaAssets({
      db,
      adminDb,
      workspaceId,
      postId,
      candidateMediaIds: removedMediaIds,
    });
    if (!detachRes.ok) {
      return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
    }
    detachedSnapshot = detachRes.snapshot;
  }

  let attachedNewIds: string[] = [];
  if (addedMediaIds.length > 0) {
    const attachRes = await attachMediaAssets({
      adminDb,
      workspaceId,
      postId,
      assetIds: addedMediaIds,
    });
    if (!attachRes.ok) {
      await restoreDetachedMediaAssets({ adminDb, workspaceId, snapshot: detachedSnapshot });
      return serviceErr(409, 'INVALID_STATE', MESSAGES_ID.MEDIA_ALREADY_ATTACHED);
    }
    attachedNewIds = attachRes.attachedIds;
  }

  return {
    ok: true,
    rollback: async () => {
      await rollbackAttachedMediaAssets({ adminDb, workspaceId, assetIds: attachedNewIds, excludePostId: postId });
      await restoreDetachedMediaAssets({ adminDb, workspaceId, snapshot: detachedSnapshot });
    },
  };
}

/**
 * Shared validation + target option sync used by `submitWorkspacePost` and `approveWorkspacePost`.
 */
async function revalidateExistingPostForPublish(params: {
  db: DbClient;
  adminDb: DbClient;
  env: Env;
  workspaceId: string;
  post: any;
}): Promise<{ ok: true; publicationCount: number } | PostServiceError> {
  const { db, adminDb, env, workspaceId, post } = params;
  const { data: targets, error: targetsError } = await db
    .from('post_targets')
    .select('id, social_account_id, platform, platform_options')
    .eq('post_id', post.id)
    .eq('workspace_id', workspaceId);

  if (targetsError) {
    return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
  }

  const targetList = (targets ?? []) as any[];
  const targetAccountIds = targetList.map((t) => t.social_account_id as string).filter(Boolean);
  const platforms = targetList.map((t) => t.platform as Platform);
  const mediaAssetIds: string[] = Array.isArray(post.media_asset_ids) ? post.media_asset_ids : [];
  const effectivePlatformOptions = buildEffectivePlatformOptions(
    post.platform_options,
    targetList,
    platforms
  );

  const validation = await validatePublishablePost({
    db,
    adminDb,
    env,
    workspaceId,
    caption: String(post.caption ?? ''),
    targetAccountIds,
    mediaAssetIds,
    platformOptions: effectivePlatformOptions,
    existingPostId: post.id,
    existingMediaIds: mediaAssetIds,
    allowExtraPlatformOptions: false,
    validatePlatformOptionsSchema: true,
  });

  if (!validation.ok) {
    return serviceErr(validation.status, statusToProblemCode(validation.status), validation.error);
  }

  const syncRes = await syncTargetPlatformOptionsIfNeeded({
    db,
    workspaceId,
    postId: post.id,
    targetList,
    effectivePlatformOptions,
  });
  if (!syncRes.ok) return syncRes;

  return { ok: true, publicationCount: targetAccountIds.length };
}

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

  const fromParam = params.from ?? null;
  const toParam = params.to ?? null;
  const from = fromParam ? (IsoDateTimeSchema.safeParse(fromParam).success ? fromParam : null) : null;
  const to = toParam ? (IsoDateTimeSchema.safeParse(toParam).success ? toParam : null) : null;
  if ((fromParam && !from) || (toParam && !to) || (from && to && from > to)) {
    return serviceErr(400, 'VALIDATION_ERROR', MESSAGES_ID.INVALID_INPUT);
  }

  const statusFilter = params.status ?? null;
  let statuses: string[] = [];
  if (statusFilter) {
    statuses = [
      ...new Set(
        statusFilter
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      ),
    ];
    if (
      statuses.length === 0 ||
      statuses.length > VALID_POST_STATUSES.size ||
      statuses.some((s) => !VALID_POST_STATUSES.has(s))
    ) {
      return serviceErr(400, 'VALIDATION_ERROR', MESSAGES_ID.INVALID_INPUT);
    }
  }

  const useRange = Boolean(from || to);
  const shouldPaginate = !useRange || paginateRange;
  const isDraftOnly =
    !useRange &&
    statuses.length > 0 &&
    statuses.every((s) => s === 'draft' || s === 'pending_approval');

  const cursorParam = params.cursor ?? null;
  const cursor = cursorParam
    ? useRange
      ? decodeCursor(cursorParam, ScheduledPostCursorSchema)
      : isDraftOnly
        ? decodeCursor(cursorParam, UpdatedPostCursorSchema)
        : (decodeCursor(cursorParam, ScheduledPostCursorSchema) ??
          decodeCursor(cursorParam, UpdatedPostCursorSchema))
    : null;
  if (cursorParam && !cursor) {
    return serviceErr(400, 'VALIDATION_ERROR', MESSAGES_ID.INVALID_INPUT);
  }

  let query = db
    .from('posts')
    .select(POST_SELECT)
    .eq('workspace_id', workspaceId);

  if (useRange) {
    query = query.order('scheduled_at', { ascending: true }).order('id', { ascending: true });
  } else if (isDraftOnly) {
    query = query.order('updated_at', { ascending: false }).order('id', { ascending: false });
  } else {
    query = query
      .order('scheduled_at', { ascending: false, nullsFirst: false })
      .order('updated_at', { ascending: false })
      .order('id', { ascending: false });
  }

  query = query.limit(shouldPaginate ? limit + 1 : 200);

  if (from) query = query.gte('scheduled_at', from);
  if (to) query = query.lt('scheduled_at', to);
  if (shouldPaginate && cursor) {
    if (useRange && 'scheduled_at' in cursor) {
      query = query.or(
        `scheduled_at.gt.${cursor.scheduled_at},and(scheduled_at.eq.${cursor.scheduled_at},id.gt.${cursor.id})`
      );
    } else if (isDraftOnly && 'updated_at' in cursor) {
      query = query.or(
        `updated_at.lt.${cursor.updated_at},and(updated_at.eq.${cursor.updated_at},id.lt.${cursor.id})`
      );
    } else if ('scheduled_at' in cursor) {
      if ('updated_at' in cursor && cursor.updated_at) {
        query = query.or(
          `scheduled_at.lt.${cursor.scheduled_at},and(scheduled_at.eq.${cursor.scheduled_at},updated_at.lt.${cursor.updated_at}),and(scheduled_at.eq.${cursor.scheduled_at},updated_at.eq.${cursor.updated_at},id.lt.${cursor.id}),scheduled_at.is.null`
        );
      } else {
        query = query.or(
          `scheduled_at.lt.${cursor.scheduled_at},and(scheduled_at.eq.${cursor.scheduled_at},id.lt.${cursor.id}),scheduled_at.is.null`
        );
      }
    } else if ('updated_at' in cursor) {
      query = query.or(
        `and(scheduled_at.is.null,updated_at.lt.${cursor.updated_at}),and(scheduled_at.is.null,updated_at.eq.${cursor.updated_at},id.lt.${cursor.id})`
      );
    }
  }

  if (statuses.length > 0) {
    query =
      statuses.length === 1
        ? query.eq('status', statuses[0] as any)
        : query.in('status', statuses as any);
  }

  const { data, error } = await query;
  if (error) {
    console.error('listWorkspacePosts query failed:', error);
    return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
  }

  const rows = data ?? [];
  if (!shouldPaginate) {
    return { ok: true, items: rows, nextCursor: null };
  }

  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items[items.length - 1] as any;
  let nextCursor: string | null = null;

  if (hasMore && last?.id) {
    if (useRange) {
      if (last.scheduled_at) {
        nextCursor = encodeCursor({ scheduled_at: last.scheduled_at, id: last.id });
      }
    } else if (isDraftOnly) {
      const sortTs = last.updated_at ?? last.created_at;
      if (sortTs) {
        nextCursor = encodeCursor({ updated_at: sortTs, id: last.id });
      }
    } else if (last.scheduled_at) {
      const sortTs = last.updated_at ?? last.created_at;
      nextCursor = encodeCursor(
        sortTs
          ? { scheduled_at: last.scheduled_at, updated_at: sortTs, id: last.id }
          : { scheduled_at: last.scheduled_at, id: last.id }
      );
    } else {
      const sortTs = last.updated_at ?? last.created_at;
      if (sortTs) {
        nextCursor = encodeCursor({ updated_at: sortTs, id: last.id });
      }
    }
  }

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

  if (error) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
  if (!data) return serviceErr(404, 'NOT_FOUND', 'Post not found.');

  return { ok: true, post: data };
}

async function resolvePatchTargetAccounts(params: {
  adminDb: DbClient;
  workspaceId: string;
  status: string;
  targetAccountIds: string[];
}): Promise<{ ok: true; accounts: any[]; platforms: Platform[] } | PostServiceError> {
  const { adminDb, workspaceId, status, targetAccountIds } = params;
  const uniqueTargetIds = [...new Set(targetAccountIds)];

  if (status !== 'draft' && uniqueTargetIds.length === 0) {
    return serviceErr(400, 'VALIDATION_ERROR', MESSAGES_ID.TARGET_ACCOUNTS_REQUIRED);
  }
  if (uniqueTargetIds.length === 0) {
    return { ok: true, accounts: [], platforms: [] };
  }

  const { data: accRows, error: accErr } = await adminDb
    .from('social_accounts')
    .select('id, platform, status, encrypted_access_token')
    .eq('workspace_id', workspaceId)
    .in('id', uniqueTargetIds);

  if (accErr) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
  if (!accRows || accRows.length !== uniqueTargetIds.length) {
    return serviceErr(400, 'VALIDATION_ERROR', MESSAGES_ID.INVALID_INPUT);
  }

  for (const a of accRows as any[]) {
    const invalidForStatus =
      status === 'draft'
        ? a.status === 'revoked' || a.status === 'pending'
        : a.status !== 'connected';
    if (invalidForStatus) {
      return serviceErr(400, 'VALIDATION_ERROR', MESSAGES_ID.INVALID_INPUT);
    }
  }

  const accounts = accRows as any[];
  return {
    ok: true,
    accounts,
    platforms: accounts.map((a) => a.platform as Platform),
  };
}

async function validateNonDraftPatch(params: {
  db: DbClient;
  adminDb: DbClient;
  env?: Env;
  workspaceId: string;
  postId: string;
  parsedData: UpdateDraftInput;
  nextCaption: string;
  nextMediaIds: string[];
  existingMediaIds: string[];
  platforms: Platform[];
  targetList: any[];
  nextAccounts: any[] | null;
  mergedPlatformOptions: Record<string, any>;
}): Promise<{ ok: true } | PostServiceError> {
  const {
    db,
    adminDb,
    env,
    workspaceId,
    postId,
    parsedData,
    nextCaption,
    nextMediaIds,
    existingMediaIds,
    platforms,
    targetList,
    nextAccounts,
    mergedPlatformOptions,
  } = params;

  const captionErr = validatePlatformOptionsForPost(nextCaption, platforms, mergedPlatformOptions as any);
  if (captionErr) {
    return serviceErr(400, 'VALIDATION_ERROR', captionErr);
  }

  if (parsedData.targetAccountIds !== undefined || parsedData.mediaAssetIds !== undefined) {
    if (!env) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
    const targetIdsForValidation = nextAccounts
      ? nextAccounts.map((a) => a.id as string)
      : targetList.map((t) => t.social_account_id as string);
    const effectiveOptions = buildEffectivePlatformOptions(mergedPlatformOptions, [], platforms);
    const validation = await validatePublishablePost({
      db,
      adminDb,
      env,
      workspaceId,
      caption: nextCaption,
      targetAccountIds: targetIdsForValidation,
      mediaAssetIds: nextMediaIds,
      platformOptions: effectiveOptions,
      mediaMetadata: parsedData.mediaMetadata,
      mediaMetadataList: parsedData.mediaMetadataList,
      existingPostId: postId,
      existingMediaIds,
      allowExtraPlatformOptions: false,
    });
    if (!validation.ok) {
      return serviceErr(validation.status, statusToProblemCode(validation.status), validation.error);
    }
    return { ok: true };
  }

  if ((parsedData.mediaMetadata || parsedData.mediaMetadataList?.length) && nextMediaIds.length > 0) {
    const metadataItems: MediaMetadata[] = [];
    for (let idx = 0; idx < nextMediaIds.length; idx++) {
      const meta =
        parsedData.mediaMetadataList?.[idx] ?? (idx === 0 ? parsedData.mediaMetadata : undefined);
      if (!meta) continue;
      const { data: assetRaw, error: assetErr } = await db
        .from('media_assets')
        .select('content_type, size_bytes')
        .eq('id', nextMediaIds[idx]!)
        .eq('workspace_id', workspaceId)
        .maybeSingle();
      if (assetErr) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
      const asset = Array.isArray(assetRaw) ? assetRaw[0] : assetRaw;
      if (asset) {
        metadataItems.push({
          contentType: (asset as any).content_type,
          sizeBytes: Number((asset as any).size_bytes ?? 0) || 0,
          width: meta.width,
          height: meta.height,
          durationSeconds: meta.durationSeconds,
        });
      }
    }
    if (metadataItems.length > 0) {
      const metaErr = validateMediaMetadataList(platforms, metadataItems);
      if (metaErr) return serviceErr(400, 'VALIDATION_ERROR', metaErr);
    }
  }

  const tiktokDurationSeconds =
    parsedData.mediaMetadata?.durationSeconds ?? parsedData.mediaMetadataList?.[0]?.durationSeconds;
  if (
    platforms.includes('tiktok') &&
    (parsedData.platformOptions?.tiktok ||
      parsedData.mediaMetadata ||
      parsedData.mediaMetadataList?.length)
  ) {
    const tokenKey = env?.TOKEN_ENCRYPTION_KEY;
    if (!tokenKey) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);

    const tiktokTargetIds = [
      ...new Set(
        targetList
          .filter((t) => t.platform === 'tiktok' && t.social_account_id)
          .map((t) => t.social_account_id)
      ),
    ];
    if (tiktokTargetIds.length > 0) {
      const { data: ttAccounts, error: ttAccErr } = await adminDb
        .from('social_accounts')
        .select('id, encrypted_access_token')
        .eq('workspace_id', workspaceId)
        .in('id', tiktokTargetIds);
      if (ttAccErr) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);

      for (const account of (ttAccounts ?? []) as any[]) {
        if (!account.encrypted_access_token) {
          return serviceErr(400, 'VALIDATION_ERROR', MESSAGES_ID.OAUTH_FAILED);
        }
        let creator;
        try {
          const token = await decryptToken(account.encrypted_access_token, tokenKey);
          creator = await fetchTikTokCreatorInfo(token);
        } catch {
          return serviceErr(502, 'INTERNAL_ERROR', MESSAGES_ID.OAUTH_FAILED);
        }
        const constraintErr = validateTikTokCreatorConstraints(
          mergedPlatformOptions.tiktok ?? {},
          creator,
          tiktokDurationSeconds
        );
        if (constraintErr) return serviceErr(400, 'VALIDATION_ERROR', constraintErr);
      }
    }
  }

  return { ok: true };
}

async function syncPatchTargets(params: {
  db: DbClient;
  workspaceId: string;
  postId: string;
  targetUserId?: string;
  targetList: any[];
  nextAccounts: any[] | null;
  patchPlatformOptions?: Record<string, unknown>;
  mergedPlatformOptions: Record<string, any>;
}): Promise<{ ok: true } | PostServiceError> {
  const {
    db,
    workspaceId,
    postId,
    targetUserId,
    targetList,
    nextAccounts,
    patchPlatformOptions,
    mergedPlatformOptions,
  } = params;

  if (nextAccounts !== null) {
    const nextAccountIdSet = new Set(nextAccounts.map((a) => a.id as string));
    const removedTargets = targetList.filter((t) => !nextAccountIdSet.has(t.social_account_id));
    const keptTargets = targetList.filter((t) => nextAccountIdSet.has(t.social_account_id));
    const existingTargetAccSet = new Set(targetList.map((t) => t.social_account_id as string));
    const addedAccounts = nextAccounts.filter((a) => !existingTargetAccSet.has(a.id as string));

    let insertedTargetIds: string[] = [];
    if (addedAccounts.length > 0) {
      const inserts = addedAccounts.map((acc) => ({
        post_id: postId,
        user_id: targetUserId,
        workspace_id: workspaceId,
        social_account_id: acc.id,
        platform: acc.platform,
        status: 'pending' as const,
        platform_options: mergedPlatformOptions[acc.platform] ?? {},
      }));
      const { data: insertedRows, error: insErr } = await db
        .from('post_targets')
        .insert(inserts)
        .select('id');
      if (insErr) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
      insertedTargetIds = ((insertedRows ?? []) as Array<{ id?: string }>)
        .map((r) => r.id)
        .filter((id): id is string => Boolean(id));
    }

    const rollbackAddedTargets = async () => {
      if (insertedTargetIds.length > 0) {
        await db
          .from('post_targets')
          .delete()
          .eq('post_id', postId)
          .eq('workspace_id', workspaceId)
          .in('id', insertedTargetIds);
      }
    };

    if (removedTargets.length > 0) {
      const removedIds = removedTargets.map((t) => t.id).filter(Boolean);
      let delQuery = db
        .from('post_targets')
        .delete()
        .eq('post_id', postId)
        .eq('workspace_id', workspaceId);
      if (removedIds.length > 0) delQuery = delQuery.in('id', removedIds);
      const { error: delErr } = await delQuery;
      if (delErr) {
        await rollbackAddedTargets();
        return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
      }
    }

    if (patchPlatformOptions !== undefined && keptTargets.length > 0) {
      const updatedKept: Array<{ id?: string; platform: Platform; originalOptions: Record<string, unknown> }> = [];
      for (const t of keptTargets) {
        const patchOpts = (patchPlatformOptions as Record<string, any>)[t.platform];
        if (patchOpts && typeof patchOpts === 'object') {
          const originalOptions = (t.platform_options ?? {}) as Record<string, unknown>;
          const nextTargetOptions = { ...(patchOpts as Record<string, unknown>) };
          let q = db
            .from('post_targets')
            .update({ platform_options: nextTargetOptions })
            .eq('post_id', postId)
            .eq('workspace_id', workspaceId);
          q = t.id ? q.eq('id', t.id) : q.eq('platform', t.platform);
          const { error: updErr } = await q;
          if (updErr) {
            for (const prev of updatedKept) {
              let rbQ = db
                .from('post_targets')
                .update({ platform_options: prev.originalOptions })
                .eq('post_id', postId)
                .eq('workspace_id', workspaceId);
              rbQ = prev.id ? rbQ.eq('id', prev.id) : rbQ.eq('platform', prev.platform);
              await rbQ;
            }
            if (removedTargets.length > 0) {
              await db.from('post_targets').insert(
                removedTargets.map((rt) => ({
                  post_id: postId,
                  user_id: targetUserId,
                  workspace_id: workspaceId,
                  social_account_id: rt.social_account_id,
                  platform: rt.platform,
                  status: 'pending' as const,
                  platform_options: rt.platform_options ?? {},
                }))
              );
            }
            await rollbackAddedTargets();
            return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
          }
          updatedKept.push({ id: t.id, platform: t.platform, originalOptions });
        }
      }
    }

    return { ok: true };
  }

  if (patchPlatformOptions) {
    // No transaction/RPC available: use narrow compensating rollback on failure.
    const updatedTargets: Array<{ id?: string; platform: Platform; originalOptions: Record<string, unknown> }> = [];
    for (const t of targetList) {
      const patchOpts = (patchPlatformOptions as Record<string, any>)[t.platform];
      if (patchOpts && typeof patchOpts === 'object') {
        const originalOptions = (t.platform_options ?? {}) as Record<string, unknown>;
        const nextTargetOptions = { ...(patchOpts as Record<string, unknown>) };
        let updateQuery = db
          .from('post_targets')
          .update({ platform_options: nextTargetOptions })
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
          for (const prev of updatedTargets) {
            let rbQuery = db
              .from('post_targets')
              .update({ platform_options: prev.originalOptions })
              .eq('post_id', postId)
              .eq('workspace_id', workspaceId);
            rbQuery = prev.id ? rbQuery.eq('id', prev.id) : rbQuery.eq('platform', prev.platform);
            await rbQuery;
          }
          return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
        }
        updatedTargets.push({ id: t.id, platform: t.platform, originalOptions });
      }
    }
  }

  return { ok: true };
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
  userId: string;
  role: WorkspaceRole;
  planId?: PlanId;
  timezone?: string | null;
  authorizeStatus?: (status: string) => boolean;
  input: unknown;
  publishingConsent?: unknown;
  publishingConsentTrusted?: boolean;
  publishingConsentUserId?: string | null;
}): Promise<UpdateWorkspacePostResult> {
  const { db, env, workspaceId, postId, input } = params;
  const parsed = UpdateDraftSchema.safeParse(input);
  if (!parsed.success) {
    return serviceErr(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT
    );
  }

  const { data: existing, error: findError } = await db
    .from('posts')
    .select('id, user_id, status, scheduled_at, daily_quota_usage_date, caption, media_asset_ids, platform_options')
    .eq('id', postId)
    .eq('workspace_id', workspaceId)
    .maybeSingle();

  if (findError) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
  if (!existing) return serviceErr(404, 'NOT_FOUND', MESSAGES_ID.INVALID_INPUT);
  if (existing.status === 'scheduled' && env && isPublishingDisabledInStaging(env)) {
    return serviceErr(409, 'INVALID_STATE', STAGING_PUBLISHING_DISABLED_MESSAGE);
  }

  const actorRole: WorkspaceRole = params.role;
  const isApprover = hasWorkspaceRole(actorRole, ['owner', 'admin']);
  const isAuthor = Boolean(params.userId && (existing as any).user_id === params.userId);
  const status = (existing as any).status as string;

  if (params.authorizeStatus && !params.authorizeStatus(status)) {
    return serviceErr(403, 'FORBIDDEN', MESSAGES_ID.FORBIDDEN);
  }

  if (status === 'draft') {
    if (!isApprover && !isAuthor) return serviceErr(403, 'FORBIDDEN', MESSAGES_ID.FORBIDDEN);
  } else if (status === 'pending_approval' || status === 'scheduled') {
    if (!isApprover) return serviceErr(403, 'FORBIDDEN', MESSAGES_ID.FORBIDDEN);
  } else {
    if (!isApprover && !isAuthor) return serviceErr(403, 'FORBIDDEN', MESSAGES_ID.FORBIDDEN);
    return serviceErr(409, 'INVALID_STATE', MESSAGES_ID.INVALID_INPUT);
  }

  if (status === 'scheduled' && parsed.data.scheduledAt === null) {
    return serviceErr(400, 'VALIDATION_ERROR', MESSAGES_ID.INVALID_SCHEDULED_AT);
  }

  const { data: targets, error: targetsError } = await db
    .from('post_targets')
    .select('id, social_account_id, platform, platform_options')
    .eq('post_id', postId)
    .eq('workspace_id', workspaceId);
  if (targetsError) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);

  const targetList = (targets ?? []) as any[];
  if (status === 'scheduled' && parsed.data.scheduledAt !== undefined &&
      targetList.some((target) => !isPlatformAvailable(String(target.platform)))) {
    return serviceErr(409, 'PLATFORM_UNAVAILABLE', MESSAGES_ID.PLATFORM_UNAVAILABLE);
  }
  if (
    status === 'scheduled' &&
    parsed.data.targetAccountIds !== undefined &&
    new Set(parsed.data.targetAccountIds).size !== targetList.length
  ) {
    return serviceErr(409, 'INVALID_STATE', MESSAGES_ID.INVALID_INPUT);
  }

  const existingMediaIds: string[] = Array.isArray((existing as any).media_asset_ids)
    ? (existing as any).media_asset_ids
    : [];
  const nextMediaIds =
    parsed.data.mediaAssetIds !== undefined
      ? [...new Set(parsed.data.mediaAssetIds)]
      : existingMediaIds;
  const nextCaption = parsed.data.caption ?? (existing as any).caption ?? '';

  if (status === 'draft') {
    if (nextCaption.trim().length === 0 && nextMediaIds.length === 0) {
      return serviceErr(400, 'VALIDATION_ERROR', MESSAGES_ID.DRAFT_EMPTY);
    }
  } else if (nextCaption.trim().length === 0) {
    return serviceErr(400, 'VALIDATION_ERROR', MESSAGES_ID.CAPTION_REQUIRED);
  }

  const adminDb = resolveAdminDb({ db, adminDb: params.adminDb, env });

  let nextAccounts: any[] | null = null;
  let platforms: Platform[] = targetList.map((t) => t.platform as Platform);
  if (parsed.data.targetAccountIds !== undefined) {
    const targetRes = await resolvePatchTargetAccounts({
      adminDb,
      workspaceId,
      status,
      targetAccountIds: parsed.data.targetAccountIds,
    });
    if (!targetRes.ok) return targetRes;
    nextAccounts = targetRes.accounts;
    platforms = targetRes.platforms;
  }

  const addedMediaIds = nextMediaIds.filter((id) => !existingMediaIds.includes(id));
  if (addedMediaIds.length > 0) {
    const mediaCheck = await validatePendingMediaAssets({
      db,
      workspaceId,
      assetIds: addedMediaIds,
    });
    if (!mediaCheck.ok) {
      return serviceErr(mediaCheck.status, statusToProblemCode(mediaCheck.status), mediaCheck.error);
    }
  }

  if (status !== 'draft' && parsed.data.platformOptions) {
    for (const key of Object.keys(parsed.data.platformOptions as Record<string, unknown>)) {
      if (!platforms.includes(key as Platform)) {
        return serviceErr(400, 'VALIDATION_ERROR', MESSAGES_ID.INVALID_INPUT);
      }
    }
  }

  const mergedPlatformOptions = mergePatchedPlatformOptions(
    (existing as any).platform_options,
    targetList,
    parsed.data.platformOptions as Record<string, unknown> | undefined
  );

  if (status !== 'draft') {
    const patchCheck = await validateNonDraftPatch({
      db,
      adminDb,
      env,
      workspaceId,
      postId,
      parsedData: parsed.data,
      nextCaption,
      nextMediaIds,
      existingMediaIds,
      platforms,
      targetList,
      nextAccounts,
      mergedPlatformOptions,
    });
    if (!patchCheck.ok) return patchCheck;
  }

  if (status === 'scheduled') {
    const { platformsRequiringPublishingConsent, validatePublishingConsentPayload, readConsentMediaVersions } = await import('../lib/publishing-consent');
    const needsConsent = platformsRequiringPublishingConsent(platforms).length > 0;
    if (needsConsent) {
      if (!env) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
      if (params.publishingConsentTrusted !== true) {
        return serviceErr(409, 'INVALID_STATE', 'Persetujuan publikasi platform wajib dikonfirmasi oleh pengguna di dashboard sebelum menjadwalkan/mempublikasikan konten ini.');
      }
      const consentCheck = validatePublishingConsentPayload({ platforms, consent: params.publishingConsent });
      if (!consentCheck.ok) return serviceErr(400, 'VALIDATION_ERROR', consentCheck.error);
      const { data: consentAssets, error: consentAssetsError } = await adminDb
        .from('media_assets')
        .select('id, object_key')
        .eq('workspace_id', workspaceId)
        .in('id', nextMediaIds);
      if (consentAssetsError) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
      try {
        const versions = await readConsentMediaVersions({
          assets: (consentAssets ?? []) as Array<{ id: string; object_key: string }>,
          mediaAssetIds: nextMediaIds,
          storage: env,
        });
        if (!versions) {
          return serviceErr(409, 'INVALID_STATE', 'Identitas media tidak dapat diverifikasi. Unggah ulang media sebelum mengizinkan publikasi.');
        }
      } catch {
        return serviceErr(503, 'INTERNAL_ERROR', 'Identitas media tidak dapat diverifikasi saat ini.');
      }
    }
  }

  let quotaMove: { oldUsageDate: string | null; newUsageDate: string } | null = null;
  let quotaNewReserved = false;
  let quotaMoveAmount = Math.max(1, targetList.length);
  let quotaBillingAccountId: string | null = null;
  if (status === 'scheduled' && parsed.data.scheduledAt !== undefined) {
    const { planId, timezone, billingAccountId, quotaTimezone } = await resolveWorkspacePlanAndTimezone(adminDb, workspaceId, {
      planId: params.planId,
      timezone: params.timezone,
    });
    quotaBillingAccountId = billingAccountId;
    const oldUsageDate = (existing as any).daily_quota_usage_date as string | null;
    const newUsageDate = resolveWorkspaceUsageDate(parsed.data.scheduledAt, quotaTimezone ?? timezone);
    if (oldUsageDate !== newUsageDate) {
      const reserveRes = await reserveDailyPostSlot(adminDb, {
        workspaceId,
        planId,
        usageDate: newUsageDate,
        amount: quotaMoveAmount,
        billingAccountId,
      });
      if (!reserveRes.ok) {
        return serviceErr(
          reserveRes.status,
          reserveRes.status === 429 ? 'QUOTA_EXCEEDED' : 'INTERNAL_ERROR',
          reserveRes.message
        );
      }
      quotaNewReserved = (getPlanDefinition(planId).maxPublicationsPerDay ?? null) !== null;
      quotaMove = { oldUsageDate, newUsageDate };
    }
  }

  const mediaDiff = await applyMediaDiff({
    db,
    adminDb,
    workspaceId,
    postId,
    existingMediaIds,
    nextMediaIds,
  });
  if (!mediaDiff.ok) {
    if (quotaMove && quotaNewReserved) {
      await releaseDailyPostSlot(adminDb, { workspaceId, usageDate: quotaMove.newUsageDate, amount: quotaMoveAmount, billingAccountId: quotaBillingAccountId });
    }
    return mediaDiff;
  }

  const originalPost = {
    caption: (existing as any).caption as string,
    scheduled_at: (existing as any).scheduled_at as string | null,
    daily_quota_usage_date: (existing as any).daily_quota_usage_date as string | null,
    media_asset_ids: existingMediaIds,
    platform_options: (existing as any).platform_options ?? {},
  };

  const update: {
    caption?: string;
    scheduled_at?: string | null;
    daily_quota_usage_date?: string | null;
    media_asset_ids?: string[];
    platform_options?: Record<string, unknown>;
    updated_at: string;
  } = {
    updated_at: new Date().toISOString(),
  };
  if (parsed.data.caption !== undefined) update.caption = parsed.data.caption;
  if (parsed.data.scheduledAt !== undefined) update.scheduled_at = parsed.data.scheduledAt;
  if (quotaMove) update.daily_quota_usage_date = quotaNewReserved ? quotaMove.newUsageDate : null;
  if (parsed.data.mediaAssetIds !== undefined) update.media_asset_ids = nextMediaIds;
  if (parsed.data.platformOptions !== undefined) update.platform_options = mergedPlatformOptions;

  let updateQuery = db
    .from('posts')
    .update(update)
    .eq('id', postId)
    .eq('workspace_id', workspaceId)
    .eq('status', status);
  if (quotaMove) {
    updateQuery = (existing as any).scheduled_at
      ? updateQuery.eq('scheduled_at', (existing as any).scheduled_at)
      : updateQuery.is('scheduled_at', null);
  }
  const { data, error } = await updateQuery
    .select(POST_MUTATION_SELECT)
    .single();

  if ((error as any)?.code === 'PGRST116' || (!error && !data)) {
    await mediaDiff.rollback();
    if (quotaMove && quotaNewReserved) {
      await releaseDailyPostSlot(adminDb, { workspaceId, usageDate: quotaMove.newUsageDate, amount: quotaMoveAmount, billingAccountId: quotaBillingAccountId });
    }
    return serviceErr(409, 'INVALID_STATE', MESSAGES_ID.INVALID_INPUT);
  }
  if (error || !data) {
    await mediaDiff.rollback();
    if (quotaMove && quotaNewReserved) {
      await releaseDailyPostSlot(adminDb, { workspaceId, usageDate: quotaMove.newUsageDate, amount: quotaMoveAmount, billingAccountId: quotaBillingAccountId });
    }
    return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
  }

  const targetSync = await syncPatchTargets({
    db,
    workspaceId,
    postId,
    targetUserId: (existing as any).user_id ?? params.userId,
    targetList,
    nextAccounts,
    patchPlatformOptions: parsed.data.platformOptions as Record<string, unknown> | undefined,
    mergedPlatformOptions,
  });

  if (!targetSync.ok) {
    const rbPayload: Record<string, unknown> = {
      caption: originalPost.caption,
      scheduled_at: originalPost.scheduled_at,
      daily_quota_usage_date: originalPost.daily_quota_usage_date,
      updated_at: new Date().toISOString(),
    };
    if (parsed.data.mediaAssetIds !== undefined) rbPayload.media_asset_ids = originalPost.media_asset_ids;
    if (parsed.data.platformOptions !== undefined) rbPayload.platform_options = originalPost.platform_options;
    await db.from('posts').update(rbPayload).eq('id', postId).eq('workspace_id', workspaceId);
    await mediaDiff.rollback();
    if (quotaMove && quotaNewReserved) {
      await releaseDailyPostSlot(adminDb, { workspaceId, usageDate: quotaMove.newUsageDate, amount: quotaMoveAmount, billingAccountId: quotaBillingAccountId });
    }
    return targetSync;
  }

  if (status === 'scheduled') {
    const { platformsRequiringPublishingConsent } = await import('../lib/publishing-consent');
    const { applyPublishingConsentToPostTargets } = await import('../lib/post-creation');
    const needsConsent = platformsRequiringPublishingConsent(platforms).length > 0;
    if (needsConsent) {
      if (!env) {
        await db.from('posts').update({ ...originalPost, updated_at: new Date().toISOString() }).eq('id', postId).eq('workspace_id', workspaceId);
        await mediaDiff.rollback();
        if (quotaMove && quotaNewReserved) {
          await releaseDailyPostSlot(adminDb, { workspaceId, usageDate: quotaMove.newUsageDate, amount: quotaMoveAmount, billingAccountId: quotaBillingAccountId });
        }
        return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
      }
      const { data: finalTargets, error: finalTargetsErr } = await db
        .from('post_targets')
        .select('id, platform, social_account_id, platform_options')
        .eq('post_id', postId)
        .eq('workspace_id', workspaceId);
      if (finalTargetsErr || !finalTargets) {
        await db.from('posts').update({ ...originalPost, updated_at: new Date().toISOString() }).eq('id', postId).eq('workspace_id', workspaceId);
        await mediaDiff.rollback();
        if (quotaMove && quotaNewReserved) {
          await releaseDailyPostSlot(adminDb, { workspaceId, usageDate: quotaMove.newUsageDate, amount: quotaMoveAmount, billingAccountId: quotaBillingAccountId });
        }
        return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
      }
      const consentRes = await applyPublishingConsentToPostTargets({
        db: adminDb,
        workspaceId,
        postId,
        caption: nextCaption,
        scheduledAt: parsed.data.scheduledAt !== undefined ? parsed.data.scheduledAt : ((existing as any).scheduled_at ?? null),
        mediaAssetIds: nextMediaIds,
        targets: (finalTargets as any[]).map((t) => ({ id: t.id, platform: t.platform, social_account_id: t.social_account_id, platform_options: t.platform_options ?? {} })),
        consent: params.publishingConsent,
        consentTrusted: params.publishingConsentTrusted === true,
        consentUserId: params.publishingConsentUserId ?? null,
        env,
      });
      if (!consentRes.ok) {
        await db.from('posts').update({ ...originalPost, updated_at: new Date().toISOString() }).eq('id', postId).eq('workspace_id', workspaceId);
        await mediaDiff.rollback();
        if (quotaMove && quotaNewReserved) {
          await releaseDailyPostSlot(adminDb, { workspaceId, usageDate: quotaMove.newUsageDate, amount: quotaMoveAmount, billingAccountId: quotaBillingAccountId });
        }
        return serviceErr(consentRes.status, statusToProblemCode(consentRes.status), consentRes.error);
      }
    }
  }

  if (quotaMove?.oldUsageDate) {
    await releaseDailyPostSlot(adminDb, { workspaceId, usageDate: quotaMove.oldUsageDate, amount: quotaMoveAmount, billingAccountId: quotaBillingAccountId });
  }

  return { ok: true, post: data };
}

export type ScheduleWorkspaceDraftResult =
  | { ok: true; post: any }
  | PostServiceError;

/**
 * Promotes an existing draft post to `scheduled` (with optional patch fields),
 * validating the merged candidate state before persisting any mutations.
 */
export async function scheduleWorkspaceDraft(params: {
  db: DbClient;
  adminDb?: DbClient;
  env: Env;
  workspaceId: string;
  postId: string;
  userId: string;
  role: WorkspaceRole;
  planId?: PlanId;
  timezone?: string | null;
  scheduledAt: string;
  patch?: unknown;
  existingPost?: any;
}): Promise<ScheduleWorkspaceDraftResult> {
  const { db, env, workspaceId, postId, userId, role, scheduledAt } = params;

  if (!hasWorkspaceRole(role, ['owner', 'admin'])) {
    return serviceErr(403, 'FORBIDDEN', MESSAGES_ID.APPROVAL_REQUIRED);
  }
  if (isPublishingDisabledInStaging(env)) {
    return serviceErr(409, 'INVALID_STATE', STAGING_PUBLISHING_DISABLED_MESSAGE);
  }

  if (!IsoDateTimeSchema.safeParse(scheduledAt).success) {
    return serviceErr(400, 'VALIDATION_ERROR', MESSAGES_ID.INVALID_SCHEDULED_AT);
  }

  let parsedPatch: UpdateDraftInput | null = null;
  if (params.patch !== undefined) {
    const hasKeys =
      Boolean(params.patch) &&
      typeof params.patch === 'object' &&
      !Array.isArray(params.patch) &&
      Object.keys(params.patch as Record<string, unknown>).length > 0;
    if (hasKeys) {
      const parsed = UpdateDraftSchema.safeParse(params.patch);
      if (!parsed.success) {
        return serviceErr(
          400,
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT
        );
      }
      parsedPatch = parsed.data;
    }
  }

  let existing = params.existingPost;
  if (!existing) {
    const { data: found, error: findError } = await db
      .from('posts')
      .select('id, user_id, status, scheduled_at, caption, media_asset_ids, platform_options')
      .eq('id', postId)
      .eq('workspace_id', workspaceId)
      .maybeSingle();
    if (findError) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
    if (!found) return serviceErr(404, 'NOT_FOUND', 'Post not found');
    existing = found;
  }

  if ((existing as any).status !== 'draft') {
    return serviceErr(409, 'INVALID_STATE', 'Only scheduled/draft posts can be rescheduled');
  }

  const { data: targets, error: targetsError } = await db
    .from('post_targets')
    .select('id, social_account_id, platform, platform_options')
    .eq('post_id', postId)
    .eq('workspace_id', workspaceId);
  if (targetsError) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);

  const targetList = (targets ?? []) as any[];
  const adminDb = resolveAdminDb({ db, adminDb: params.adminDb, env });
  const existingMediaIds: string[] = Array.isArray((existing as any).media_asset_ids)
    ? (existing as any).media_asset_ids
    : [];
  const nextMediaIds =
    parsedPatch?.mediaAssetIds !== undefined
      ? [...new Set(parsedPatch.mediaAssetIds)]
      : existingMediaIds;
  const nextCaption = parsedPatch?.caption ?? String((existing as any).caption ?? '');

  let nextAccounts: any[] | null = null;
  let candidateTargetIds: string[];
  let candidatePlatforms: Platform[];
  if (parsedPatch?.targetAccountIds !== undefined) {
    const targetRes = await resolvePatchTargetAccounts({
      adminDb,
      workspaceId,
      status: 'scheduled',
      targetAccountIds: parsedPatch.targetAccountIds,
    });
    if (!targetRes.ok) return targetRes;
    nextAccounts = targetRes.accounts;
    candidateTargetIds = nextAccounts.map((a) => a.id as string);
    candidatePlatforms = targetRes.platforms;
  } else {
    candidateTargetIds = targetList.map((t) => t.social_account_id as string).filter(Boolean);
    candidatePlatforms = targetList.map((t) => t.platform as Platform);
  }

  if (parsedPatch?.platformOptions) {
    for (const key of Object.keys(parsedPatch.platformOptions as Record<string, unknown>)) {
      if (!candidatePlatforms.includes(key as Platform)) {
        return serviceErr(400, 'VALIDATION_ERROR', MESSAGES_ID.INVALID_INPUT);
      }
    }
  }

  const relevantTargets =
    nextAccounts !== null
      ? targetList.filter((t) => candidateTargetIds.includes(t.social_account_id))
      : targetList;

  const mergedPlatformOptions = mergePatchedPlatformOptions(
    (existing as any).platform_options,
    relevantTargets,
    parsedPatch?.platformOptions as Record<string, unknown> | undefined
  );
  const effectivePlatformOptions = buildEffectivePlatformOptions(
    mergedPlatformOptions,
    [],
    candidatePlatforms
  );

  // Validate full merged candidate state BEFORE persisting any mutations.
  const validation = await validatePublishablePost({
    db,
    adminDb,
    env,
    workspaceId,
    caption: nextCaption,
    targetAccountIds: candidateTargetIds,
    mediaAssetIds: nextMediaIds,
    platformOptions: effectivePlatformOptions,
    mediaMetadata: parsedPatch?.mediaMetadata,
    mediaMetadataList: parsedPatch?.mediaMetadataList,
    existingPostId: postId,
    existingMediaIds,
    allowExtraPlatformOptions: false,
    validatePlatformOptionsSchema: true,
  });
  if (!validation.ok) {
    return serviceErr(validation.status, statusToProblemCode(validation.status), validation.error);
  }

  const { planId, timezone, billingAccountId, quotaTimezone } = await resolveWorkspacePlanAndTimezone(adminDb, workspaceId, {
    planId: params.planId,
    timezone: params.timezone,
  });
  const publicationCount = candidateTargetIds.length;
  const usageDate = resolveWorkspaceUsageDate(scheduledAt, quotaTimezone ?? timezone);
  const quotaReservation = await reservePublicationQuotaSlots(adminDb, {
    workspaceId,
    planId,
    publicationCount,
    billingAccountId,
    reservationKeyPrefix: `post:${postId}:schedule`,
    timezone: quotaTimezone ?? timezone,
  });
  if (!quotaReservation.ok) {
    return serviceErr(
      quotaReservation.status,
      quotaReservation.status === 429 ? 'QUOTA_EXCEEDED' : 'INTERNAL_ERROR',
      quotaReservation.message
    );
  }

  const reserveRes = await reserveDailyPostSlot(adminDb, {
    workspaceId,
    planId,
    usageDate,
    amount: publicationCount,
    billingAccountId,
  });
  if (!reserveRes.ok) {
    await releasePublicationQuotaSlots(adminDb, quotaReservation.reserved);
    return serviceErr(
      reserveRes.status,
      reserveRes.status === 429 ? 'QUOTA_EXCEEDED' : 'INTERNAL_ERROR',
      reserveRes.message
    );
  }

  const mediaDiff = await applyMediaDiff({
    db,
    adminDb,
    workspaceId,
    postId,
    existingMediaIds,
    nextMediaIds,
  });
  if (!mediaDiff.ok) {
    if ((getPlanDefinition(planId).maxPublicationsPerDay ?? null) !== null) {
      await releaseDailyPostSlot(adminDb, { workspaceId, usageDate, amount: publicationCount, billingAccountId });
    }
    await releasePublicationQuotaSlots(adminDb, quotaReservation.reserved);
    return mediaDiff;
  }

  const originalPost = {
    caption: (existing as any).caption as string,
    scheduled_at: ((existing as any).scheduled_at ?? null) as string | null,
    media_asset_ids: existingMediaIds,
    platform_options: (existing as any).platform_options ?? {},
    status: 'draft' as const,
  };

  const now = new Date().toISOString();
  const postUpdate: Record<string, unknown> = {
    status: 'scheduled',
    scheduled_at: scheduledAt,
    daily_quota_usage_date: (getPlanDefinition(planId).maxPublicationsPerDay ?? null) !== null ? usageDate : null,
    updated_at: now,
  };
  if (parsedPatch?.caption !== undefined) postUpdate.caption = parsedPatch.caption;
  if (parsedPatch?.mediaAssetIds !== undefined) postUpdate.media_asset_ids = nextMediaIds;
  if (parsedPatch?.platformOptions !== undefined) postUpdate.platform_options = mergedPlatformOptions;

  const { data: updated, error: updateError } = await db
    .from('posts')
    .update(postUpdate)
    .eq('id', postId)
    .eq('workspace_id', workspaceId)
    .eq('status', 'draft')
    .select(POST_MUTATION_SELECT)
    .maybeSingle();

  if (updateError) {
    await mediaDiff.rollback();
    if ((getPlanDefinition(planId).maxPublicationsPerDay ?? null) !== null) await releaseDailyPostSlot(adminDb, { workspaceId, usageDate, amount: publicationCount, billingAccountId });
    await releasePublicationQuotaSlots(adminDb, quotaReservation.reserved);
    return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
  }
  if (!updated) {
    await mediaDiff.rollback();
    if ((getPlanDefinition(planId).maxPublicationsPerDay ?? null) !== null) await releaseDailyPostSlot(adminDb, { workspaceId, usageDate, amount: publicationCount, billingAccountId });
    await releasePublicationQuotaSlots(adminDb, quotaReservation.reserved);
    return serviceErr(409, 'INVALID_STATE', 'Only scheduled/draft posts can be rescheduled');
  }

  let targetSync: { ok: true } | PostServiceError;
  if (nextAccounts !== null) {
    targetSync = await syncPatchTargets({
      db,
      workspaceId,
      postId,
      targetUserId: (existing as any).user_id ?? userId,
      targetList,
      nextAccounts,
      patchPlatformOptions: parsedPatch?.platformOptions as Record<string, unknown> | undefined,
      mergedPlatformOptions: effectivePlatformOptions,
    });
    if (targetSync.ok && !parsedPatch?.platformOptions) {
      const nextAccountIdSet = new Set(nextAccounts.map((a) => a.id as string));
      const keptTargets = targetList.filter((t) => nextAccountIdSet.has(t.social_account_id));
      if (keptTargets.length > 0) {
        targetSync = await syncTargetPlatformOptionsIfNeeded({
          db,
          workspaceId,
          postId,
          targetList: keptTargets,
          effectivePlatformOptions,
        });
      }
    }
  } else {
    targetSync = await syncTargetPlatformOptionsIfNeeded({
      db,
      workspaceId,
      postId,
      targetList,
      effectivePlatformOptions,
    });
  }

  if (!targetSync.ok) {
    await db
      .from('posts')
      .update({
        status: originalPost.status,
        scheduled_at: originalPost.scheduled_at,
        caption: originalPost.caption,
        media_asset_ids: originalPost.media_asset_ids,
        platform_options: originalPost.platform_options,
        updated_at: new Date().toISOString(),
      })
      .eq('id', postId)
      .eq('workspace_id', workspaceId);
    await mediaDiff.rollback();
    if ((getPlanDefinition(planId).maxPublicationsPerDay ?? null) !== null) await releaseDailyPostSlot(adminDb, { workspaceId, usageDate, amount: publicationCount, billingAccountId });
    await releasePublicationQuotaSlots(adminDb, quotaReservation.reserved);
    return targetSync;
  }

  return { ok: true, post: updated };
}

export type SubmitWorkspacePostResult =
  | { ok: true; post: any }
  | PostServiceError;

export async function submitWorkspacePost(params: {
  db: DbClient;
  adminDb?: DbClient;
  env: Env;
  workspaceId: string;
  postId: string;
  userId: string;
  role: WorkspaceRole;
  input?: unknown;
}): Promise<SubmitWorkspacePostResult> {
  const { db, env, workspaceId, postId, userId, role } = params;
  const parsed = SubmitForApprovalSchema.safeParse(params.input ?? {});
  if (!parsed.success) {
    return serviceErr(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT
    );
  }

  const { data: post, error: findError } = await db
    .from('posts')
    .select('id, user_id, status, caption, scheduled_at, media_asset_ids, platform_options')
    .eq('id', postId)
    .eq('workspace_id', workspaceId)
    .maybeSingle();

  if (findError) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
  if (!post) return serviceErr(404, 'NOT_FOUND', MESSAGES_ID.INVALID_INPUT);

  const isApprover = hasWorkspaceRole(role, ['owner', 'admin']);
  const isAuthor = (post as any).user_id === userId;
  if (!isApprover && !isAuthor) {
    return serviceErr(403, 'FORBIDDEN', MESSAGES_ID.FORBIDDEN);
  }
  if ((post as any).status !== 'draft') {
    return serviceErr(409, 'INVALID_STATE', MESSAGES_ID.INVALID_INPUT);
  }

  const adminDb = resolveAdminDb({ db, adminDb: params.adminDb, env });
  const check = await revalidateExistingPostForPublish({ db, adminDb, env, workspaceId, post });
  if (!check.ok) return check;

  const nextScheduledAt =
    parsed.data.scheduledAt !== undefined ? parsed.data.scheduledAt : ((post as any).scheduled_at ?? null);
  const now = new Date().toISOString();

  const { data: updated, error: updateError } = await db
    .from('posts')
    .update({
      status: 'pending_approval',
      scheduled_at: nextScheduledAt,
      submitted_by: userId,
      submitted_at: now,
      rejection_reason: null,
      updated_at: now,
    })
    .eq('id', postId)
    .eq('workspace_id', workspaceId)
    .eq('status', 'draft')
    .select(POST_MUTATION_SELECT)
    .maybeSingle();

  if (updateError) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
  if (!updated) return serviceErr(409, 'INVALID_STATE', MESSAGES_ID.INVALID_INPUT);

  return { ok: true, post: updated };
}

export type WithdrawWorkspacePostResult =
  | { ok: true; post: any }
  | PostServiceError;

export async function withdrawWorkspacePost(params: {
  db: DbClient;
  workspaceId: string;
  postId: string;
  userId: string;
  role: WorkspaceRole;
}): Promise<WithdrawWorkspacePostResult> {
  const { db, workspaceId, postId, userId, role } = params;

  const { data: post, error: findError } = await db
    .from('posts')
    .select('id, user_id, status')
    .eq('id', postId)
    .eq('workspace_id', workspaceId)
    .maybeSingle();

  if (findError) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
  if (!post) return serviceErr(404, 'NOT_FOUND', MESSAGES_ID.INVALID_INPUT);

  const isApprover = hasWorkspaceRole(role, ['owner', 'admin']);
  const isAuthor = (post as any).user_id === userId;
  if (!isApprover && !isAuthor) {
    return serviceErr(403, 'FORBIDDEN', MESSAGES_ID.FORBIDDEN);
  }
  if ((post as any).status !== 'pending_approval') {
    return serviceErr(409, 'INVALID_STATE', MESSAGES_ID.INVALID_INPUT);
  }

  const now = new Date().toISOString();
  const { data: updated, error: updateError } = await db
    .from('posts')
    .update({
      status: 'draft',
      submitted_by: null,
      submitted_at: null,
      updated_at: now,
    })
    .eq('id', postId)
    .eq('workspace_id', workspaceId)
    .eq('status', 'pending_approval')
    .select(POST_MUTATION_SELECT)
    .maybeSingle();

  if (updateError) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
  if (!updated) return serviceErr(409, 'INVALID_STATE', MESSAGES_ID.INVALID_INPUT);

  return { ok: true, post: updated };
}

export type ApproveWorkspacePostResult =
  | { ok: true; post: any; dispatch: 'scheduled' | 'immediate' | 'fallback' }
  | PostServiceError;

export async function approveWorkspacePost(params: {
  db: DbClient;
  adminDb?: DbClient;
  env: Env;
  workspaceId: string;
  postId: string;
  userId: string;
  role: WorkspaceRole;
  planId?: PlanId;
  timezone?: string | null;
  input?: unknown;
  publishingConsent?: unknown;
  publishingConsentTrusted?: boolean;
  publishingConsentUserId?: string | null;
  getExecutionCtx?: () => { waitUntil: (promise: Promise<unknown>) => void } | undefined;
  correlationId?: string;
}): Promise<ApproveWorkspacePostResult> {
  const { db, env, workspaceId, postId, userId, role } = params;

  if (!hasWorkspaceRole(role, ['owner', 'admin'])) {
    return serviceErr(403, 'FORBIDDEN', MESSAGES_ID.FORBIDDEN);
  }

  const parsed = ApprovePostSchema.safeParse(params.input ?? {});
  if (!parsed.success) {
    return serviceErr(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT
    );
  }
  if (isPublishingDisabledInStaging(env)) {
    return serviceErr(409, 'INVALID_STATE', STAGING_PUBLISHING_DISABLED_MESSAGE);
  }

  const { data: post, error: findError } = await db
    .from('posts')
    .select('id, user_id, status, caption, scheduled_at, media_asset_ids, platform_options')
    .eq('id', postId)
    .eq('workspace_id', workspaceId)
    .maybeSingle();

  if (findError) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
  if (!post) return serviceErr(404, 'NOT_FOUND', MESSAGES_ID.INVALID_INPUT);
  if ((post as any).status !== 'pending_approval') {
    return serviceErr(409, 'INVALID_STATE', MESSAGES_ID.INVALID_INPUT);
  }

  let targetScheduledAt: string;
  if (parsed.data.publishNow) {
    targetScheduledAt = new Date().toISOString();
  } else {
    const candidate = parsed.data.scheduledAt ?? (post as any).scheduled_at ?? null;
    const scheduledMs = candidate ? Date.parse(candidate) : Number.NaN;
    if (!candidate || !Number.isFinite(scheduledMs) || scheduledMs <= Date.now()) {
      return serviceErr(400, 'VALIDATION_ERROR', MESSAGES_ID.INVALID_SCHEDULED_AT);
    }
    targetScheduledAt = candidate;
  }

  const adminDb = resolveAdminDb({ db, adminDb: params.adminDb, env });
  const check = await revalidateExistingPostForPublish({ db, adminDb, env, workspaceId, post });
  if (!check.ok) return check;
  const publicationCount = check.publicationCount;

  const { platformsRequiringPublishingConsent } = await import('../lib/publishing-consent');
  const { data: approveTargets, error: approveTargetsErr } = await db
    .from('post_targets')
    .select('id, platform, social_account_id, platform_options')
    .eq('post_id', postId)
    .eq('workspace_id', workspaceId);
  if (approveTargetsErr || !approveTargets) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
  const approveTargetList = approveTargets as any[];
  const needsConsent = platformsRequiringPublishingConsent(approveTargetList.map((t) => t.platform as Platform)).length > 0;
  let consentRollback: () => Promise<void> = async () => {};
  if (needsConsent) {
    const { validatePublishingConsentPayload, readConsentMediaVersions } = await import('../lib/publishing-consent');
    if (params.publishingConsentTrusted !== true) {
      return serviceErr(409, 'INVALID_STATE', 'Persetujuan publikasi platform wajib dikonfirmasi oleh pengguna di dashboard sebelum menjadwalkan/mempublikasikan konten ini.');
    }
    const consentCheck = validatePublishingConsentPayload({ platforms: approveTargetList.map((t) => t.platform as Platform), consent: params.publishingConsent });
    if (!consentCheck.ok) return serviceErr(400, 'VALIDATION_ERROR', consentCheck.error);
    const { data: consentAssets, error: consentAssetsError } = await adminDb
      .from('media_assets')
      .select('id, object_key')
      .eq('workspace_id', workspaceId)
      .in('id', Array.isArray((post as any).media_asset_ids) ? (post as any).media_asset_ids : []);
    if (consentAssetsError) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
    try {
      const versions = await readConsentMediaVersions({
        assets: (consentAssets ?? []) as Array<{ id: string; object_key: string }>,
        mediaAssetIds: Array.isArray((post as any).media_asset_ids) ? (post as any).media_asset_ids : [],
        storage: env,
      });
      if (!versions) return serviceErr(409, 'INVALID_STATE', 'Identitas media tidak dapat diverifikasi. Unggah ulang media sebelum mengizinkan publikasi.');
    } catch {
      return serviceErr(503, 'INTERNAL_ERROR', 'Identitas media tidak dapat diverifikasi saat ini.');
    }

    const { applyPublishingConsentToPostTargets } = await import('../lib/post-creation');
    const consentRes = await applyPublishingConsentToPostTargets({
      db: adminDb,
      workspaceId,
      postId,
      caption: String((post as any).caption ?? ''),
      scheduledAt: targetScheduledAt,
      mediaAssetIds: Array.isArray((post as any).media_asset_ids) ? (post as any).media_asset_ids : [],
      targets: approveTargetList.map((t) => ({ id: t.id, platform: t.platform, social_account_id: t.social_account_id, platform_options: t.platform_options ?? {} })),
      consent: params.publishingConsent,
      consentTrusted: params.publishingConsentTrusted === true,
      consentUserId: params.publishingConsentUserId ?? userId,
      env,
    });
    if (!consentRes.ok) return serviceErr(consentRes.status, statusToProblemCode(consentRes.status), consentRes.error);
    consentRollback = consentRes.rollback;
  }

  const { planId, timezone, billingAccountId, quotaTimezone } = await resolveWorkspacePlanAndTimezone(adminDb, workspaceId, {
    planId: params.planId,
    timezone: params.timezone,
  });
  const usageDate = resolveWorkspaceUsageDate(
    parsed.data.publishNow ? null : targetScheduledAt,
    quotaTimezone ?? timezone
  );
  const quotaReservation = await reservePublicationQuotaSlots(adminDb, {
    workspaceId,
    planId,
    publicationCount,
    billingAccountId,
    reservationKeyPrefix: `post:${postId}:approve`,
    timezone: quotaTimezone ?? timezone,
  });
  if (!quotaReservation.ok) {
    await consentRollback();
    return serviceErr(
      quotaReservation.status,
      quotaReservation.status === 429 ? 'QUOTA_EXCEEDED' : 'INTERNAL_ERROR',
      quotaReservation.message
    );
  }

  const reserveRes = await reserveDailyPostSlot(adminDb, {
    workspaceId,
    planId,
    usageDate,
    amount: publicationCount,
    billingAccountId,
  });
  if (!reserveRes.ok) {
    await releasePublicationQuotaSlots(adminDb, quotaReservation.reserved);
    await consentRollback();
    return serviceErr(
      reserveRes.status,
      reserveRes.status === 429 ? 'QUOTA_EXCEEDED' : 'INTERNAL_ERROR',
      reserveRes.message
    );
  }

  const now = new Date().toISOString();
  const { data: updated, error: updateError } = await db
    .from('posts')
    .update({
      status: 'scheduled',
      scheduled_at: targetScheduledAt,
      daily_quota_usage_date: (getPlanDefinition(planId).maxPublicationsPerDay ?? null) !== null ? usageDate : null,
      reviewed_by: userId,
      reviewed_at: now,
      rejection_reason: null,
      updated_at: now,
    })
    .eq('id', postId)
    .eq('workspace_id', workspaceId)
    .eq('status', 'pending_approval')
    .select(POST_MUTATION_SELECT)
    .maybeSingle();

  if (updateError) {
    if ((getPlanDefinition(planId).maxPublicationsPerDay ?? null) !== null) await releaseDailyPostSlot(adminDb, { workspaceId, usageDate, amount: publicationCount, billingAccountId });
    await releasePublicationQuotaSlots(adminDb, quotaReservation.reserved);
    await consentRollback();
    return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
  }
  if (!updated) {
    if ((getPlanDefinition(planId).maxPublicationsPerDay ?? null) !== null) await releaseDailyPostSlot(adminDb, { workspaceId, usageDate, amount: publicationCount, billingAccountId });
    await releasePublicationQuotaSlots(adminDb, quotaReservation.reserved);
    await consentRollback();
    return serviceErr(409, 'INVALID_STATE', MESSAGES_ID.INVALID_INPUT);
  }

  let dispatch: 'scheduled' | 'immediate' | 'fallback' = 'scheduled';
  if (parsed.data.publishNow) {
    dispatch = await dispatchImmediatePublishing({
      env,
      postId,
      correlationId: params.correlationId ?? crypto.randomUUID(),
      getDispatcher: params.getExecutionCtx ?? (() => undefined),
      runPublisher: () => runScheduledPublisher(env),
    });
  }

  return { ok: true, post: updated, dispatch };
}

export type RejectWorkspacePostResult =
  | { ok: true; post: any }
  | PostServiceError;

export async function rejectWorkspacePost(params: {
  db: DbClient;
  workspaceId: string;
  postId: string;
  userId: string;
  role: WorkspaceRole;
  input?: unknown;
}): Promise<RejectWorkspacePostResult> {
  const { db, workspaceId, postId, userId, role } = params;

  if (!hasWorkspaceRole(role, ['owner', 'admin'])) {
    return serviceErr(403, 'FORBIDDEN', MESSAGES_ID.FORBIDDEN);
  }

  const parsed = RejectPostSchema.safeParse(params.input ?? {});
  if (!parsed.success) {
    return serviceErr(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT
    );
  }

  const { data: post, error: findError } = await db
    .from('posts')
    .select('id, status')
    .eq('id', postId)
    .eq('workspace_id', workspaceId)
    .maybeSingle();

  if (findError) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
  if (!post) return serviceErr(404, 'NOT_FOUND', MESSAGES_ID.INVALID_INPUT);
  if ((post as any).status !== 'pending_approval') {
    return serviceErr(409, 'INVALID_STATE', MESSAGES_ID.INVALID_INPUT);
  }

  const now = new Date().toISOString();
  const { data: updated, error: updateError } = await db
    .from('posts')
    .update({
      status: 'draft',
      reviewed_by: userId,
      reviewed_at: now,
      rejection_reason: parsed.data.reason ?? null,
      updated_at: now,
    })
    .eq('id', postId)
    .eq('workspace_id', workspaceId)
    .eq('status', 'pending_approval')
    .select(POST_MUTATION_SELECT)
    .maybeSingle();

  if (updateError) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
  if (!updated) return serviceErr(409, 'INVALID_STATE', MESSAGES_ID.INVALID_INPUT);

  return { ok: true, post: updated };
}

export type DeleteOrCancelWorkspacePostResult =
  | { ok: true; id: string; action: 'deleted' | 'cancelled' }
  | PostServiceError;

export type CancelWorkspacePostResult = DeleteOrCancelWorkspacePostResult;

export async function deleteOrCancelWorkspacePost(params: {
  db: DbClient;
  adminDb?: DbClient;
  env?: Env;
  workspaceId: string;
  postId: string;
  userId: string;
  role: WorkspaceRole;
  timezone?: string | null;
  authorizeStatus?: (status: string) => boolean;
}): Promise<DeleteOrCancelWorkspacePostResult> {
  const { db, workspaceId, postId } = params;

  const { data: post, error: findError } = await db
    .from('posts')
    .select('id, user_id, status, scheduled_at, daily_quota_usage_date, finalized_at, media_asset_ids')
    .eq('id', postId)
    .eq('workspace_id', workspaceId)
    .maybeSingle();

  if (findError) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
  if (!post) return serviceErr(404, 'NOT_FOUND', MESSAGES_ID.INVALID_INPUT);

  const actorRole: WorkspaceRole = params.role;
  const isApprover = hasWorkspaceRole(actorRole, ['owner', 'admin']);
  const isAuthor = Boolean(params.userId && (post as any).user_id === params.userId);
  const status = (post as any).status as string;

  if (params.authorizeStatus && !params.authorizeStatus(status)) {
    return serviceErr(403, 'FORBIDDEN', MESSAGES_ID.FORBIDDEN);
  }

  if (status === 'draft' || status === 'pending_approval') {
    if (!isApprover && !isAuthor) {
      return serviceErr(403, 'FORBIDDEN', MESSAGES_ID.FORBIDDEN);
    }

    const mediaIds: string[] = Array.isArray((post as any).media_asset_ids)
      ? (post as any).media_asset_ids
      : [];

    const { data: deleted, error: deleteErr } = await db
      .from('posts')
      .delete()
      .eq('id', postId)
      .eq('workspace_id', workspaceId)
      .eq('status', status)
      .select('id')
      .maybeSingle();

    if (deleteErr) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
    if (!deleted) return serviceErr(409, 'INVALID_STATE', MESSAGES_ID.INVALID_INPUT);

    await releaseUnreferencedMediaAssets({
      db,
      adminDb: params.adminDb,
      workspaceId,
      postId,
      candidateMediaIds: mediaIds,
    });

    return { ok: true, id: postId, action: 'deleted' };
  }

  if (!isApprover) {
    return serviceErr(403, 'FORBIDDEN', MESSAGES_ID.FORBIDDEN);
  }

  const { data: targets } = await db
    .from('post_targets')
    .select('id, status')
    .eq('post_id', postId)
    .eq('workspace_id', workspaceId);

  const targetList = (targets ?? []) as Array<{ id: string; status: string }>;
  const hasInFlight = targetList.some((t) => t.status === 'processing');

  if (status === 'published' || status === 'cancelled') {
    return serviceErr(409, 'INVALID_STATE', MESSAGES_ID.POST_NOT_CANCELLABLE);
  }
  if (status === 'processing' && hasInFlight) {
    return serviceErr(409, 'INVALID_STATE', MESSAGES_ID.POST_IN_PROGRESS);
  }

  const now = new Date().toISOString();
  const { data: cancelledRows, error: postErr } = await db
    .from('posts')
    .update({
      status: 'cancelled',
      finalized_at: (post as any).finalized_at ?? now,
      updated_at: now,
    })
    .eq('id', postId)
    .eq('workspace_id', workspaceId)
    .eq('status', status)
    .select('id');

  if (postErr) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
  if (Array.isArray(cancelledRows) && cancelledRows.length === 0) {
    return serviceErr(409, 'INVALID_STATE', MESSAGES_ID.POST_NOT_CANCELLABLE);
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

  if (status === 'scheduled') {
    const adminDb = resolveAdminDb({ db, adminDb: params.adminDb, env: params.env });
    const { billingAccountId } = await resolveWorkspacePlanAndTimezone(adminDb, workspaceId, {});
    const usageDate = (post as any).daily_quota_usage_date as string | null;
    if (usageDate) {
      await releaseDailyPostSlot(adminDb, { workspaceId, usageDate, billingAccountId });
    }
    if (typeof adminDb?.rpc === 'function') {
      try {
        await adminDb.rpc('finalize_billing_quota_slots_for_post', { p_post_id: postId, p_outcome: 'released' });
      } catch (err) {
        console.error('finalize_billing_quota_slots_for_post failed:', err);
      }
    }
  }

  return { ok: true, id: postId, action: 'cancelled' };
}

export const cancelWorkspacePost = deleteOrCancelWorkspacePost;

export type PublishWorkspacePostNowResult =
  | { ok: true; post: any; dispatch: 'immediate' | 'fallback' }
  | PostServiceError;

export async function publishWorkspacePostNow(params: {
  db: DbClient;
  adminDb?: DbClient;
  env: Env;
  workspaceId: string;
  postId: string;
  role: WorkspaceRole;
  planId?: PlanId;
  timezone?: string | null;
  publishingConsent?: unknown;
  publishingConsentTrusted?: boolean;
  publishingConsentUserId?: string | null;
  getExecutionCtx: () => { waitUntil: (promise: Promise<unknown>) => void } | undefined;
  correlationId?: string;
}): Promise<PublishWorkspacePostNowResult> {
  const { db, env, workspaceId, postId, getExecutionCtx } = params;

  if (!hasWorkspaceRole(params.role, ['owner', 'admin'])) {
    return serviceErr(403, 'FORBIDDEN', MESSAGES_ID.FORBIDDEN);
  }
  if (isPublishingDisabledInStaging(env)) {
    return serviceErr(409, 'INVALID_STATE', STAGING_PUBLISHING_DISABLED_MESSAGE);
  }

  const { data: existing, error: findError } = await db
    .from('posts')
    .select('id, status, scheduled_at, daily_quota_usage_date, caption, media_asset_ids')
    .eq('id', postId)
    .eq('workspace_id', workspaceId)
    .maybeSingle();

  if (findError) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
  if (!existing) return serviceErr(404, 'NOT_FOUND', MESSAGES_ID.INVALID_INPUT);
  if (existing.status !== 'scheduled') {
    return serviceErr(409, 'INVALID_STATE', 'Only scheduled posts can be published immediately.');
  }

  const adminDb = resolveAdminDb({ db, adminDb: params.adminDb, env });
  const { planId, timezone, billingAccountId, quotaTimezone } = await resolveWorkspacePlanAndTimezone(adminDb, workspaceId, {
    planId: params.planId,
    timezone: params.timezone,
  });
  const { data: targetRows, error: targetError } = await db
    .from('post_targets')
    .select('id, platform, social_account_id, platform_options')
    .eq('post_id', postId)
    .eq('workspace_id', workspaceId);
  if (targetError) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
  if (!Array.isArray(targetRows) || targetRows.length === 0) {
    return serviceErr(409, 'INVALID_STATE', MESSAGES_ID.TARGET_ACCOUNTS_REQUIRED);
  }
  if (targetRows.some((target: any) => !isPlatformAvailable(String(target.platform)))) {
    return serviceErr(409, 'PLATFORM_UNAVAILABLE', MESSAGES_ID.PLATFORM_UNAVAILABLE);
  }
  const publicationCount = targetRows.length;
  const now = new Date().toISOString();

  const { platformsRequiringPublishingConsent } = await import('../lib/publishing-consent');
  const needsConsent = platformsRequiringPublishingConsent(targetRows.map((t: any) => t.platform as Platform)).length > 0;
  if (needsConsent) {
    const { validatePublishingConsentPayload, readConsentMediaVersions } = await import('../lib/publishing-consent');
    if (params.publishingConsentTrusted !== true) {
      return serviceErr(409, 'INVALID_STATE', 'Persetujuan publikasi platform wajib dikonfirmasi oleh pengguna di dashboard sebelum menjadwalkan/mempublikasikan konten ini.');
    }
    const consentCheck = validatePublishingConsentPayload({ platforms: targetRows.map((t: any) => t.platform as Platform), consent: params.publishingConsent });
    if (!consentCheck.ok) return serviceErr(400, 'VALIDATION_ERROR', consentCheck.error);
    const { data: consentAssets, error: consentAssetsError } = await adminDb
      .from('media_assets')
      .select('id, object_key')
      .eq('workspace_id', workspaceId)
      .in('id', Array.isArray((existing as any).media_asset_ids) ? (existing as any).media_asset_ids : []);
    if (consentAssetsError) return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
    try {
      const versions = await readConsentMediaVersions({
        assets: (consentAssets ?? []) as Array<{ id: string; object_key: string }>,
        mediaAssetIds: Array.isArray((existing as any).media_asset_ids) ? (existing as any).media_asset_ids : [],
        storage: env,
      });
      if (!versions) return serviceErr(409, 'INVALID_STATE', 'Identitas media tidak dapat diverifikasi. Unggah ulang media sebelum mengizinkan publikasi.');
    } catch {
      return serviceErr(503, 'INTERNAL_ERROR', 'Identitas media tidak dapat diverifikasi saat ini.');
    }
  }

  const oldUsageDate = (existing as any).daily_quota_usage_date as string | null;
  const newUsageDate = resolveWorkspaceUsageDate(now, quotaTimezone ?? timezone);

  let reservedNewSlot = false;
  if (oldUsageDate !== newUsageDate) {
    const reserveRes = await reserveDailyPostSlot(adminDb, {
      workspaceId,
      planId,
      usageDate: newUsageDate,
      amount: publicationCount,
      billingAccountId,
    });
    if (!reserveRes.ok) {
      return serviceErr(
        reserveRes.status,
        reserveRes.status === 429 ? 'QUOTA_EXCEEDED' : 'INTERNAL_ERROR',
        reserveRes.message
      );
    }
    reservedNewSlot = (getPlanDefinition(planId).maxPublicationsPerDay ?? null) !== null;
  }

  const { data: updated, error: updateError } = await db
    .from('posts')
    .update({ scheduled_at: now, daily_quota_usage_date: oldUsageDate === newUsageDate ? oldUsageDate : (reservedNewSlot ? newUsageDate : null), updated_at: now })
    .eq('id', postId)
    .eq('workspace_id', workspaceId)
    .eq('status', 'scheduled')
    .select('id, caption, scheduled_at, status, updated_at')
    .maybeSingle();

  if (updateError) {
    if (reservedNewSlot) {
      await releaseDailyPostSlot(adminDb, { workspaceId, usageDate: newUsageDate, amount: publicationCount, billingAccountId });
    }
    return serviceErr(500, 'INTERNAL_ERROR', MESSAGES_ID.INTERNAL_ERROR);
  }
  if (!updated) {
    if (reservedNewSlot) {
      await releaseDailyPostSlot(adminDb, { workspaceId, usageDate: newUsageDate, amount: publicationCount, billingAccountId });
    }
    return serviceErr(409, 'INVALID_STATE', 'Only scheduled posts can be published immediately.');
  }

  if (needsConsent) {
    const { applyPublishingConsentToPostTargets } = await import('../lib/post-creation');
    const consentRes = await applyPublishingConsentToPostTargets({
      db: adminDb,
      workspaceId,
      postId,
      caption: String((existing as any).caption ?? ''),
      scheduledAt: now,
      mediaAssetIds: Array.isArray((existing as any).media_asset_ids) ? (existing as any).media_asset_ids : [],
      targets: targetRows.map((t: any) => ({ id: t.id, platform: t.platform, social_account_id: t.social_account_id, platform_options: t.platform_options ?? {} })),
      consent: params.publishingConsent,
      consentTrusted: params.publishingConsentTrusted === true,
      consentUserId: params.publishingConsentUserId ?? null,
      env,
    });
    if (!consentRes.ok) {
      await db
        .from('posts')
        .update({
          scheduled_at: (existing as any).scheduled_at ?? null,
          daily_quota_usage_date: (existing as any).daily_quota_usage_date ?? null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', postId)
        .eq('workspace_id', workspaceId)
        .eq('status', 'scheduled');
      if (reservedNewSlot) {
        await releaseDailyPostSlot(adminDb, { workspaceId, usageDate: newUsageDate, amount: publicationCount, billingAccountId });
      }
      return serviceErr(consentRes.status, statusToProblemCode(consentRes.status), consentRes.error);
    }
  }

  if (oldUsageDate && oldUsageDate !== newUsageDate) {
    await releaseDailyPostSlot(adminDb, { workspaceId, usageDate: oldUsageDate, amount: publicationCount, billingAccountId });
  }

  const dispatch = await dispatchImmediatePublishing({
    env,
    postId,
    correlationId: params.correlationId ?? crypto.randomUUID(),
    getDispatcher: getExecutionCtx,
    runPublisher: () => runScheduledPublisher(env),
  });

  return { ok: true, post: updated, dispatch };
}
