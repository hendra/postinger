import { z } from 'zod';
import { MESSAGES_ID } from '@postinger/shared';
import { dispatchInBackground } from '../lib/background';
import { decodeCursor, encodeCursor } from '../lib/pagination';
import type { ProblemCode } from '../lib/problem-details';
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
  workspaceId: string;
  postId: string;
  input: unknown;
}): Promise<UpdateWorkspacePostResult> {
  const { db, workspaceId, postId, input } = params;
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
    .select('id, status, scheduled_at')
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
