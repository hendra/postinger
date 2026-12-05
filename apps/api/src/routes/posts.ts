import { Hono } from 'hono';
import { z } from 'zod';
import { createPresignedPutUrl, headTigrisObject } from '../lib/tigris';
import { authMiddleware } from '../middleware/auth';
import { userRateLimit } from '../middleware/rate-limit';
import { MESSAGES_ID, CreatePostSchema, FREE_TIER_QUOTAS, type Platform } from '@postinger/shared';

const UpdatePostSchema = z.object({
  caption: z.string().max(2200).optional(),
  scheduledAt: z.string().datetime({ offset: true, message: MESSAGES_ID.INVALID_SCHEDULED_AT }).optional(),
});
import { mediaRequirementError } from '@postinger/shared';
import { createSupabaseAdmin } from '@postinger/db';
import { DB_ERROR_CODES, isDbError } from '../lib/db-errors';
import { dispatchInBackground } from '../lib/background';
import { runScheduledPublisher } from '../cron/publisher';
import type { AppEnv } from '../types';

export const postRoutes = new Hono<AppEnv>();

postRoutes.use('*', authMiddleware);

const DEFAULT_PAGE_LIMIT = 20;
const MAX_PAGE_LIMIT = 50;
const CursorSchema = z.object({ scheduled_at: z.string().datetime({ offset: true }), id: z.string().uuid() });
function encodeCursor(cur: { scheduled_at: string; id: string }) {
  return btoa(JSON.stringify(cur)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function decodeCursor(raw: string) {
  try {
    const padded = raw.replace(/-/g, '+').replace(/_/g, '/');
    const p = CursorSchema.safeParse(JSON.parse(atob(padded)));
    return p.success ? p.data : null;
  } catch { return null; }
}

postRoutes.get('/', async (c) => {
  const user = c.get('user');
  const supabaseUser = c.get('supabaseUser');
  const rawLimit = Number(c.req.query('limit') ?? DEFAULT_PAGE_LIMIT);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, Math.trunc(rawLimit)), MAX_PAGE_LIMIT) : DEFAULT_PAGE_LIMIT;
  const cursorParam = c.req.query('cursor');
  const cursor = cursorParam ? decodeCursor(cursorParam) : null;
  if (cursorParam && !cursor) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  const fromParam = c.req.query('from');
  const toParam = c.req.query('to');
  const rangeSchema = z.string().datetime({ offset: true });
  const from = fromParam ? (rangeSchema.safeParse(fromParam).success ? fromParam : null) : null;
  const to = toParam ? (rangeSchema.safeParse(toParam).success ? toParam : null) : null;
  if ((fromParam && !from) || (toParam && !to)) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  if (from && to && from > to) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  const useRange = Boolean(from || to);

  let query = supabaseUser
    .from('posts')
    .select(`id, user_id, caption, media_asset_ids, scheduled_at, status, locked_at, created_at, updated_at,
      post_targets (id, post_id, social_account_id, platform, status, attempts, next_retry_at, external_post_id, last_error, published_at,
        social_accounts (id, platform, platform_account_id, account_name, avatar_url, status))`)
    .eq('user_id', user.id)
    .order('scheduled_at', { ascending: useRange })
    .order('id', { ascending: useRange })
    .limit(useRange ? 200 : limit + 1);

  if (from) query = query.gte('scheduled_at', from);
  if (to) query = query.lt('scheduled_at', to);
  if (!useRange && cursor) query = query.or(`scheduled_at.lt.${cursor.scheduled_at},and(scheduled_at.eq.${cursor.scheduled_at},id.lt.${cursor.id})`);
  const statusFilter = c.req.query('status');
  if (statusFilter) {
    const valid = new Set(['scheduled','processing','published','partial_failed','failed','cancelled']);
    const statuses = statusFilter.split(',').map((s) => s.trim()).filter(Boolean);
    if (statuses.length === 0 || statuses.length > 6 || statuses.some((s) => !valid.has(s))) {
      return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
    }
    query = statuses.length === 1 ? query.eq('status', statuses[0] as any) : query.in('status', statuses as any);
  }
  const { data, error } = await query;
  if (error) {
    console.error('GET /v1/posts query failed:', error);
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }
  const rows = data ?? [];
  if (useRange) {
    return c.json({ items: rows, nextCursor: null }, 200);
  }
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items[items.length - 1] as any;
  const nextCursor = hasMore && last?.scheduled_at && last?.id ? encodeCursor({ scheduled_at: last.scheduled_at, id: last.id }) : null;
  return c.json({ items, nextCursor }, 200);
});

postRoutes.post('/', userRateLimit('posts:create', 20, 60_000), async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const parsed = CreatePostSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT }, 400);
  }

  const user = c.get('user');
  const supabaseUser = c.get('supabaseUser');
  const env = c.env;
  const {
    caption,
    scheduledAt: requestedScheduledAt,
    targetAccountIds,
    mediaAssetIds,
    platformOptions,
    publishNow,
  } = parsed.data;

  // Immediate publishing reuses the scheduled pipeline: the post is stored as
  // `scheduled` with a due timestamp, then the existing claim/publish/finalize
  // run is dispatched right after commit. Claiming is atomic, so a concurrent
  // cron pass cannot publish the same target twice.
  const scheduledAt = publishNow ? new Date().toISOString() : requestedScheduledAt;

  // Quota check
  const startOfMonth = new Date();
  startOfMonth.setUTCDate(1); startOfMonth.setUTCHours(0, 0, 0, 0);
  const nextMonth = new Date(startOfMonth); nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);

  const { count, error: countError } = await supabaseUser
    .from('posts')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', user.id)
    .neq('status', 'cancelled')
    .gte('scheduled_at', startOfMonth.toISOString())
    .lt('scheduled_at', nextMonth.toISOString());
  if (countError) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  if ((count ?? 0) >= FREE_TIER_QUOTAS.maxScheduledPostsPerMonth) {
    return c.json({ error: MESSAGES_ID.QUOTA_POSTS_EXCEEDED }, 429);
  }

  // Fetch target accounts
  const uniqueTargetIds = [...new Set(targetAccountIds)];
  const { data: accounts, error: accError } = await supabaseUser
    .from('social_accounts')
    .select('id, platform, status')
    .eq('user_id', user.id)
    .in('id', uniqueTargetIds);

  if (accError) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  if (!accounts || accounts.length !== uniqueTargetIds.length) {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  }
  for (const a of accounts) {
    if (a.status !== 'connected') return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  }

  const platforms = accounts.map((a) => a.platform as Platform);

  // Validate platform option relevance and presence
  const optKeys = Object.keys(platformOptions ?? {});
  for (const k of optKeys) {
    if (!platforms.includes(k as Platform)) {
      return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
    }
  }
  if (platforms.includes('youtube') && !platformOptions?.youtube?.title) {
    return c.json({ error: MESSAGES_ID.PLATFORM_OPTIONS_REQUIRED }, 400);
  }
  if (platforms.includes('tiktok') && !platformOptions?.tiktok?.privacyLevel) {
    return c.json({ error: MESSAGES_ID.TIKTOK_PRIVACY_REQUIRED }, 400);
  }

  // Media validation
  const uniqueMediaIds = [...new Set(mediaAssetIds ?? [])];
  let mediaContentType: string | null = null;
  let mediaObjectKey: string | null = null;

  if (uniqueMediaIds.length > 0) {
    const assetId = uniqueMediaIds[0];
    const { data: assetRaw, error: assetError } = await supabaseUser
      .from('media_assets')
      .select('id, user_id, object_key, content_type, status')
      .eq('id', assetId)
      .eq('user_id', user.id)
      .maybeSingle();
    const asset = Array.isArray(assetRaw) ? assetRaw[0] : assetRaw;
    if (assetError) {
      console.error('POST /v1/posts media asset lookup failed:', {
        code: assetError.code,
        message: assetError.message,
        assetId,
      });
      return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
    }
    if (!asset) return c.json({ error: MESSAGES_ID.MEDIA_OWNERSHIP_INVALID }, 400);
    if ((asset as any).status !== 'pending') return c.json({ error: MESSAGES_ID.MEDIA_ALREADY_ATTACHED }, 409);
    mediaContentType = asset.content_type;
    mediaObjectKey = asset.object_key;

    const mediaErr = mediaRequirementError(platforms, mediaContentType);
    if (mediaErr) return c.json({ error: mediaErr }, 400);

    let exists: boolean | null;
    try {
      exists = await headTigrisObject({
        accessKeyId: env.TIGRIS_ACCESS_KEY_ID,
        secretAccessKey: env.TIGRIS_SECRET_ACCESS_KEY,
        bucket: env.TIGRIS_BUCKET,
        endpoint: env.TIGRIS_ENDPOINT,
        region: env.TIGRIS_REGION,
        objectKey: mediaObjectKey!,
      });
    } catch (error) {
      console.error('POST /v1/posts Tigris media check failed:', {
        endpoint: env.TIGRIS_ENDPOINT,
        region: env.TIGRIS_REGION,
        bucket: env.TIGRIS_BUCKET,
        objectKey: mediaObjectKey,
        error: error instanceof Error ? error.message : String(error),
      });
      exists = null;
    }
    if (exists === null) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
    if (exists === false) return c.json({ error: MESSAGES_ID.MEDIA_UPLOAD_INCOMPLETE }, 400);
  } else {
    const mediaErr = mediaRequirementError(platforms, null);
    if (mediaErr) return c.json({ error: mediaErr }, 400);
  }

  // Insert post
  const { data: post, error: postError } = await supabaseUser
    .from('posts')
    .insert({
      user_id: user.id,
      caption,
      media_asset_ids: uniqueMediaIds,
      scheduled_at: scheduledAt,
      status: 'scheduled',
    })
    .select('id, user_id, caption, media_asset_ids, scheduled_at, status, created_at, updated_at')
    .single();

  if (isDbError(postError, DB_ERROR_CODES.POST_QUOTA_EXCEEDED)) {
    return c.json({ error: MESSAGES_ID.QUOTA_POSTS_EXCEEDED }, 429);
  }
  if (postError || !post) {
    console.error('POST /v1/posts insert failed:', {
      code: postError?.code,
      message: postError?.message,
      hasMedia: uniqueMediaIds.length > 0,
    });
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }

  // Atomically attach media
  if (uniqueMediaIds.length > 0) {
    const supabaseAdmin = createSupabaseAdmin(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
    const { data: attached } = await supabaseAdmin
      .from('media_assets')
      .update({ status: 'attached', attached_post_id: post.id })
      .eq('id', uniqueMediaIds[0])
      .eq('user_id', user.id)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();
    if (!attached) {
      await supabaseUser.from('posts').delete().eq('id', post.id).eq('user_id', user.id);
      return c.json({ error: MESSAGES_ID.MEDIA_ALREADY_ATTACHED }, 409);
    }
  }

  const targetInserts = accounts.map((acc) => ({
    post_id: post.id,
    user_id: user.id,
    social_account_id: acc.id,
    platform: acc.platform,
    status: 'pending' as const,
    platform_options: (platformOptions as any)?.[acc.platform] ?? {},
  }));

  const { data: targets, error: targetsError } = await supabaseUser
    .from('post_targets')
    .insert(targetInserts)
    .select('id, post_id, social_account_id, platform, status, platform_options, created_at');

  if (targetsError) {
    console.error('POST /v1/posts target insert failed:', {
      code: targetsError.code,
      message: targetsError.message,
      postId: post.id,
    });
    if (uniqueMediaIds.length > 0) {
      const supabaseAdmin = createSupabaseAdmin(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
      await supabaseAdmin.from('media_assets').update({ status: 'pending', attached_post_id: null }).eq('id', uniqueMediaIds[0]).eq('user_id', user.id);
    }
    await supabaseUser.from('posts').delete().eq('id', post.id).eq('user_id', user.id);
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }

  // `dispatch` tells the client whether the immediate background run started.
  // It is never a claim that the post was published.
  let dispatch: 'scheduled' | 'immediate' | 'fallback' = 'scheduled';
  if (publishNow) {
    dispatch = dispatchInBackground(
      () => c.executionCtx,
      () => runScheduledPublisher(env)
    )
      ? 'immediate'
      : 'fallback';
  }

  return c.json({ post, targets: targets ?? [], dispatch }, 201);
});

postRoutes.patch('/:id', async (c) => {
  const postId = c.req.param('id');
  const rawBody = await c.req.json().catch(() => null);
  const parsed = UpdatePostSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT }, 400);
  }
  const user = c.get('user');
  const supabaseUser = c.get('supabaseUser');
  const { data: existing } = await supabaseUser.from('posts').select('id, status, scheduled_at').eq('id', postId).eq('user_id', user.id).maybeSingle();
  if (!existing) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 404);
  if (existing.status !== 'scheduled') return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 409);

  if (parsed.data.scheduledAt !== undefined) {
    const oldD = new Date(existing.scheduled_at);
    const newD = new Date(parsed.data.scheduledAt);
    const moved = oldD.getUTCMonth() !== newD.getUTCMonth() || oldD.getUTCFullYear() !== newD.getUTCFullYear();
    if (moved) {
      const start = new Date(Date.UTC(newD.getUTCFullYear(), newD.getUTCMonth(), 1));
      const end = new Date(Date.UTC(newD.getUTCFullYear(), newD.getUTCMonth() + 1, 1));
      const { count, error: countErr } = await supabaseUser.from('posts').select('id', { count: 'exact', head: true }).eq('user_id', user.id).neq('status', 'cancelled').gte('scheduled_at', start.toISOString()).lt('scheduled_at', end.toISOString());
      if (countErr) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
      if ((count ?? 0) >= FREE_TIER_QUOTAS.maxScheduledPostsPerMonth) return c.json({ error: MESSAGES_ID.QUOTA_POSTS_EXCEEDED }, 429);
    }
  }

  const update: { caption?: string; scheduled_at?: string; updated_at: string } = { updated_at: new Date().toISOString() };
  if (parsed.data.caption !== undefined) update.caption = parsed.data.caption;
  if (parsed.data.scheduledAt !== undefined) update.scheduled_at = parsed.data.scheduledAt;

  const { data, error } = await supabaseUser.from('posts').update(update).eq('id', postId).eq('user_id', user.id).select('id, caption, scheduled_at, status, updated_at').single();
  if (isDbError(error, DB_ERROR_CODES.POST_QUOTA_EXCEEDED)) {
    return c.json({ error: MESSAGES_ID.QUOTA_POSTS_EXCEEDED }, 429);
  }
  if (error || !data) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  return c.json({ post: data });
});

postRoutes.delete('/:id', async (c) => {
  const postId = c.req.param('id');
  const user = c.get('user');
  const supabaseUser = c.get('supabaseUser');

  const { data: post } = await supabaseUser
    .from('posts')
    .select('id, status, finalized_at')
    .eq('id', postId)
    .eq('user_id', user.id)
    .maybeSingle();
  if (!post) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 404);

  const { data: targets } = await supabaseUser
    .from('post_targets')
    .select('id, status')
    .eq('post_id', postId)
    .eq('user_id', user.id);

  const targetList = targets ?? [];
  const hasInFlight = targetList.some((t) => t.status === 'processing');

  if (post.status === 'published') return c.json({ error: MESSAGES_ID.POST_NOT_CANCELLABLE }, 409);
  if (post.status === 'processing' && hasInFlight) return c.json({ error: MESSAGES_ID.POST_IN_PROGRESS }, 409);
  if (post.status === 'cancelled') return c.json({ error: MESSAGES_ID.POST_NOT_CANCELLABLE }, 409);

  const now = new Date().toISOString();
  const { error: postErr } = await supabaseUser
    .from('posts')
    .update({ status: 'cancelled', finalized_at: post.finalized_at ?? now, updated_at: now })
    .eq('id', postId)
    .eq('user_id', user.id);
  if (postErr) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);

  // Cancel non-published targets only
  const nonPublished = targetList.filter((t) => t.status !== 'published').map((t) => t.id);
  if (nonPublished.length > 0) {
    await supabaseUser.from('post_targets').update({ status: 'cancelled', updated_at: now }).in('id', nonPublished);
  }

  return c.json({ ok: true });
});
