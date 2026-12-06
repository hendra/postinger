import { Hono } from 'hono';
import { z } from 'zod';
import { createPresignedPutUrl, headTigrisObject } from '../lib/tigris';
import { createScheduledPost } from '../lib/post-creation';
import { authMiddleware } from '../middleware/auth';
import { workspaceMiddleware } from '../lib/workspace';
import { userRateLimit } from '../middleware/rate-limit';
import { MESSAGES_ID, CreatePostSchema, MediaMetadataSchema, PlatformOptionsSchema, validatePlatformOptionsForPost, validateMediaMetadata, type Platform } from '@postinger/shared';

const UpdatePostSchema = z.object({
  caption: z.string().max(2200).optional(),
  scheduledAt: z.string().datetime({ offset: true, message: MESSAGES_ID.INVALID_SCHEDULED_AT }).optional(),
  platformOptions: PlatformOptionsSchema.optional(),
  mediaMetadata: MediaMetadataSchema.optional(),
});
import { createSupabaseAdmin } from '@postinger/db';
import { dispatchInBackground } from '../lib/background';
import { runScheduledPublisher } from '../cron/publisher';
import { decryptToken } from '../lib/crypto';
import { fetchTikTokCreatorInfo, validateTikTokCreatorConstraints } from '../lib/tiktok-creator-info';
import type { AppEnv } from '../types';

export const postRoutes = new Hono<AppEnv>();

postRoutes.use('*', authMiddleware);
postRoutes.use('*', workspaceMiddleware);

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
  const workspace = c.get('workspace');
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
        post_target_analytics (views, impressions, reach, likes, comments, shares, saves, sync_status, fetched_at),
        social_accounts (id, platform, platform_account_id, account_name, avatar_url, status))`)
    .eq('workspace_id', workspace.id)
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
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');
  const env = c.env;
  const {
    caption,
    scheduledAt: requestedScheduledAt,
    targetAccountIds,
    mediaAssetIds,
    platformOptions,
    publishNow,
    mediaMetadata,
  } = parsed.data;

  // Immediate publishing reuses the scheduled pipeline: the post is stored as
  // `scheduled` with a due timestamp, then the existing claim/publish/finalize
  // run is dispatched right after commit. Claiming is atomic, so a concurrent
  // cron pass cannot publish the same target twice.
  const scheduledAt = publishNow ? new Date().toISOString() : requestedScheduledAt;


  const supabaseAdmin = createSupabaseAdmin(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
  const created = await createScheduledPost({
    db: supabaseUser,
    adminDb: supabaseAdmin,
    env,
    workspaceId: workspace.id,
    userId: user.id,
    input: {
      caption,
      scheduledAt,
      targetAccountIds,
      mediaAssetIds,
      platformOptions,
      publishNow,
      mediaMetadata,
    },
  });
  if (!created.ok) return c.json({ error: created.error }, created.status as any);
  const { post, targets } = created;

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
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');
  const { data: existing } = await supabaseUser.from('posts').select('id, status, scheduled_at, caption, media_asset_ids').eq('id', postId).eq('workspace_id', workspace.id).maybeSingle();
  if (!existing) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 404);
  if (existing.status !== 'scheduled') return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 409);

  const { data: targets, error: targetsError } = await supabaseUser
    .from('post_targets')
    .select('id, social_account_id, platform, platform_options')
    .eq('post_id', postId)
    .eq('workspace_id', workspace.id);
  if (targetsError) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  const targetList = (targets ?? []) as any[];
  const platforms = targetList.map((t) => t.platform as Platform);

  if (parsed.data.platformOptions) {
    for (const key of Object.keys(parsed.data.platformOptions as Record<string, unknown>)) {
      if (!platforms.includes(key as Platform)) {
        return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
      }
    }
  }

  // Merge platform options: per-target existing options overridden by patch payload per platform.
  const mergedPlatformOptions: Record<string, any> = {};
  for (const t of targetList) {
    mergedPlatformOptions[t.platform] = { ...(t.platform_options ?? {}), ...(((parsed.data.platformOptions as any) ?? {})[t.platform] ?? {}) };
  }

  const nextCaption = parsed.data.caption ?? (existing as any).caption ?? '';
  const captionErr = validatePlatformOptionsForPost(nextCaption, platforms, mergedPlatformOptions as any);
  if (captionErr) return c.json({ error: captionErr }, 400);

  if (parsed.data.mediaMetadata) {
    const mediaIds = Array.isArray((existing as any).media_asset_ids) ? (existing as any).media_asset_ids : [];
    if (mediaIds.length > 0) {
      const { data: assetRaw } = await supabaseUser
        .from('media_assets')
        .select('content_type, size_bytes')
        .eq('id', mediaIds[0])
        .eq('workspace_id', workspace.id)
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
        if (metaErr) return c.json({ error: metaErr }, 400);
      }
    }
  }

  if (platforms.includes('tiktok') && (parsed.data.platformOptions?.tiktok || parsed.data.mediaMetadata)) {
    const tokenKey = c.env.TOKEN_ENCRYPTION_KEY;
    if (!tokenKey) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
    const tiktokTargetIds = [...new Set(targetList.filter((t) => t.platform === 'tiktok' && t.social_account_id).map((t) => t.social_account_id))];
    if (tiktokTargetIds.length > 0) {
      const supabaseAdmin = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);
      const { data: ttAccounts, error: ttAccErr } = await supabaseAdmin
        .from('social_accounts')
        .select('id, encrypted_access_token')
        .eq('workspace_id', workspace.id)
        .in('id', tiktokTargetIds);
      if (ttAccErr) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
      for (const account of (ttAccounts ?? []) as any[]) {
        if (!account.encrypted_access_token) return c.json({ error: MESSAGES_ID.OAUTH_FAILED }, 400);
        let creator;
        try {
          const token = await decryptToken(account.encrypted_access_token, tokenKey);
          creator = await fetchTikTokCreatorInfo(token);
        } catch {
          return c.json({ error: MESSAGES_ID.OAUTH_FAILED }, 502);
        }
        const constraintErr = validateTikTokCreatorConstraints(
          mergedPlatformOptions.tiktok ?? {},
          creator,
          parsed.data.mediaMetadata?.durationSeconds
        );
        if (constraintErr) return c.json({ error: constraintErr }, 400);
      }
    }
  }

  const originalPost = {
    caption: (existing as any).caption as string,
    scheduled_at: (existing as any).scheduled_at as string,
  };

  const update: { caption?: string; scheduled_at?: string; updated_at: string } = { updated_at: new Date().toISOString() };
  if (parsed.data.caption !== undefined) update.caption = parsed.data.caption;
  if (parsed.data.scheduledAt !== undefined) update.scheduled_at = parsed.data.scheduledAt;

  const { data, error } = await supabaseUser.from('posts').update(update).eq('id', postId).eq('workspace_id', workspace.id).select('id, caption, scheduled_at, status, updated_at').single();
  if (error || !data) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);

  // If platform options were patched, update per-target options.
  // No transaction/RPC available: use narrow compensating rollback on failure.
  if (parsed.data.platformOptions) {
    const updatedTargets: Array<{ id?: string; platform: Platform; originalOptions: Record<string, unknown> }> = [];
    for (const t of targetList) {
      const patchOpts = ((parsed.data.platformOptions as any) ?? {})[t.platform];
      if (patchOpts && typeof patchOpts === 'object') {
        const originalOptions = (t.platform_options ?? {}) as Record<string, unknown>;
        const merged = { ...originalOptions, ...patchOpts };
        let updateQuery = supabaseUser
          .from('post_targets')
          .update({ platform_options: merged })
          .eq('post_id', postId)
          .eq('workspace_id', workspace.id);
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
            let rbQuery = supabaseUser
              .from('post_targets')
              .update({ platform_options: prev.originalOptions })
              .eq('post_id', postId)
              .eq('workspace_id', workspace.id);
            rbQuery = prev.id ? rbQuery.eq('id', prev.id) : rbQuery.eq('platform', prev.platform);
            const { error: rbTargetErr } = await rbQuery;
            if (rbTargetErr) {
              console.error('posts.patch rollback target failed:', { postId, platform: prev.platform, code: (rbTargetErr as any).code, message: (rbTargetErr as any).message });
            }
          }
          const { error: rbPostErr } = await supabaseUser
            .from('posts')
            .update({ caption: originalPost.caption, scheduled_at: originalPost.scheduled_at, updated_at: new Date().toISOString() })
            .eq('id', postId)
            .eq('workspace_id', workspace.id);
          if (rbPostErr) {
            console.error('posts.patch rollback post failed:', { postId, code: (rbPostErr as any).code, message: (rbPostErr as any).message });
          }
          return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
        }
        updatedTargets.push({ id: t.id, platform: t.platform, originalOptions });
      }
    }
  }

  return c.json({ post: data });
});

postRoutes.delete('/:id', async (c) => {
  const postId = c.req.param('id');
  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');

  const { data: post } = await supabaseUser
    .from('posts')
    .select('id, status, finalized_at')
    .eq('id', postId)
    .eq('workspace_id', workspace.id)
    .maybeSingle();
  if (!post) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 404);

  const { data: targets } = await supabaseUser
    .from('post_targets')
    .select('id, status')
    .eq('post_id', postId)
    .eq('workspace_id', workspace.id);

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
    .eq('workspace_id', workspace.id);
  if (postErr) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);

  // Cancel non-published targets only
  const nonPublished = targetList.filter((t) => t.status !== 'published').map((t) => t.id);
  if (nonPublished.length > 0) {
    await supabaseUser.from('post_targets').update({ status: 'cancelled', updated_at: now }).in('id', nonPublished);
  }

  return c.json({ ok: true });
});
