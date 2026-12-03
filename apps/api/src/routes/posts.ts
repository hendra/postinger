import { Hono } from 'hono';
import { z } from 'zod';
import type { Database, PostStatus } from '@postinger/db';
import { CreatePostSchema, FREE_TIER_QUOTAS, MESSAGES_ID } from '@postinger/shared';
import { authMiddleware } from '../middleware/auth';
import type { AppEnv } from '../types';

const DEFAULT_PAGE_LIMIT = 20;
const MAX_PAGE_LIMIT = 50;
const VALID_POST_STATUSES = new Set<PostStatus>([
  'scheduled',
  'processing',
  'published',
  'partial_failed',
  'failed',
  'cancelled',
]);

const UpdatePostSchema = z.object({
  caption: z.string().max(2200).optional(),
  scheduledAt: z
    .string()
    .datetime({ offset: true, message: MESSAGES_ID.INVALID_SCHEDULED_AT })
    .optional(),
});

const CursorSchema = z.object({
  scheduled_at: z.string().datetime({ offset: true }),
  id: z.string().uuid(),
});

type PostsCursor = z.infer<typeof CursorSchema>;

function encodeCursor(cursor: PostsCursor): string {
  return btoa(JSON.stringify(cursor))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function decodeCursor(raw: string): PostsCursor | null {
  try {
    const padded = raw.replace(/-/g, '+').replace(/_/g, '/');
    const parsed = CursorSchema.safeParse(JSON.parse(atob(padded)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function getMonthBoundsUtc(isoDate: string): { start: string; end: string } {
  const date = new Date(isoDate);
  const start = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1, 0, 0, 0, 0));
  return { start: start.toISOString(), end: end.toISOString() };
}

async function countMonthlyScheduledPosts(
  supabaseUser: AppEnv['Variables']['supabaseUser'],
  userId: string,
  isoDate: string
): Promise<{ count: number; error: unknown }> {
  const { start, end } = getMonthBoundsUtc(isoDate);
  const { count, error } = await supabaseUser
    .from('posts')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .neq('status', 'cancelled')
    .gte('scheduled_at', start)
    .lt('scheduled_at', end);

  return { count: count ?? 0, error };
}

export const postRoutes = new Hono<AppEnv>();

postRoutes.use('*', authMiddleware);

postRoutes.get('/', async (c) => {
  const user = c.get('user');
  const supabaseUser = c.get('supabaseUser');

  const rawLimit = Number(c.req.query('limit') ?? DEFAULT_PAGE_LIMIT);
  const limit = Number.isFinite(rawLimit)
    ? Math.min(Math.max(1, Math.trunc(rawLimit)), MAX_PAGE_LIMIT)
    : DEFAULT_PAGE_LIMIT;

  const cursorParam = c.req.query('cursor');
  const cursor = cursorParam ? decodeCursor(cursorParam) : null;
  if (cursorParam && !cursor) {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  }

  let query = supabaseUser
    .from('posts')
    .select(
      `
      id, user_id, caption, media_asset_ids, scheduled_at, status, locked_at, created_at, updated_at,
      post_targets (
        id, post_id, social_account_id, platform, status, attempts, next_retry_at, external_post_id, last_error, published_at,
        social_accounts (
          id, platform, platform_account_id, account_name, avatar_url, status
        )
      )
    `
    )
    .eq('user_id', user.id)
    .order('scheduled_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit + 1);

  if (cursor) {
    query = query.or(
      `scheduled_at.lt.${cursor.scheduled_at},and(scheduled_at.eq.${cursor.scheduled_at},id.lt.${cursor.id})`
    );
  }

  const statusFilter = c.req.query('status');
  if (statusFilter) {
    if (!VALID_POST_STATUSES.has(statusFilter as PostStatus)) {
      return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
    }
    query = query.eq('status', statusFilter as PostStatus);
  }

  const { data, error } = await query;
  if (error) {
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }

  const rows = data ?? [];
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const lastItem = items[items.length - 1] as { scheduled_at?: string; id?: string } | undefined;
  const nextCursor =
    hasMore && lastItem?.scheduled_at && lastItem?.id
      ? encodeCursor({ scheduled_at: lastItem.scheduled_at, id: lastItem.id })
      : null;

  return c.json({ items, nextCursor }, 200);
});

postRoutes.post('/', async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const parsed = CreatePostSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT },
      400
    );
  }

  const user = c.get('user');
  const supabaseUser = c.get('supabaseUser');
  const { caption, scheduledAt, targetAccountIds, mediaAssetIds } = parsed.data;
  const uniqueAccountIds = [...new Set(targetAccountIds)];
  const uniqueMediaIds = [...new Set(mediaAssetIds)];

  const { count: monthlyCount, error: quotaError } = await countMonthlyScheduledPosts(
    supabaseUser,
    user.id,
    scheduledAt
  );

  if (quotaError) {
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }

  if (monthlyCount >= FREE_TIER_QUOTAS.maxScheduledPostsPerMonth) {
    return c.json({ error: MESSAGES_ID.QUOTA_POSTS_EXCEEDED }, 429);
  }

  const { data: accounts, error: accountsError } = await supabaseUser
    .from('social_accounts')
    .select('id, platform, status')
    .eq('user_id', user.id)
    .in('id', uniqueAccountIds);

  if (accountsError) {
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }

  if (!accounts || accounts.length !== uniqueAccountIds.length) {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  }

  if (uniqueMediaIds.length > 0) {
    const { data: assets, error: assetsError } = await supabaseUser
      .from('media_assets')
      .select('id')
      .eq('user_id', user.id)
      .in('id', uniqueMediaIds);

    if (assetsError) {
      return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
    }

    if (!assets || assets.length !== uniqueMediaIds.length) {
      return c.json({ error: MESSAGES_ID.MEDIA_OWNERSHIP_INVALID }, 400);
    }
  }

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

  if (postError || !post) {
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }

  const targetInserts = accounts.map((acc) => ({
    post_id: post.id,
    user_id: user.id,
    social_account_id: acc.id,
    platform: acc.platform,
    status: 'pending' as const,
  }));

  const { data: targets, error: targetsError } = await supabaseUser
    .from('post_targets')
    .insert(targetInserts)
    .select('id, post_id, social_account_id, platform, status, created_at');

  if (targetsError) {
    await supabaseUser.from('posts').delete().eq('id', post.id).eq('user_id', user.id);
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }

  if (uniqueMediaIds.length > 0) {
    await supabaseUser
      .from('media_assets')
      .update({ status: 'uploaded' })
      .eq('user_id', user.id)
      .in('id', uniqueMediaIds);
  }

  return c.json({ post, targets: targets ?? [] }, 201);
});

postRoutes.patch('/:id', async (c) => {
  const postId = c.req.param('id');
  const rawBody = await c.req.json().catch(() => null);
  const parsed = UpdatePostSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT },
      400
    );
  }

  const user = c.get('user');
  const supabaseUser = c.get('supabaseUser');

  if (parsed.data.scheduledAt !== undefined) {
    const { data: existing, error: fetchError } = await supabaseUser
      .from('posts')
      .select('id, scheduled_at')
      .eq('id', postId)
      .eq('user_id', user.id)
      .eq('status', 'scheduled')
      .maybeSingle();

    if (fetchError) {
      return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
    }
    if (!existing) {
      return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 404);
    }

    const oldMonth = getMonthBoundsUtc(existing.scheduled_at).start;
    const newMonth = getMonthBoundsUtc(parsed.data.scheduledAt).start;
    if (oldMonth !== newMonth) {
      const { count: monthlyCount, error: quotaError } = await countMonthlyScheduledPosts(
        supabaseUser,
        user.id,
        parsed.data.scheduledAt
      );
      if (quotaError) {
        return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
      }
      if (monthlyCount >= FREE_TIER_QUOTAS.maxScheduledPostsPerMonth) {
        return c.json({ error: MESSAGES_ID.QUOTA_POSTS_EXCEEDED }, 429);
      }
    }
  }

  const updates: Database['public']['Tables']['posts']['Update'] = {
    updated_at: new Date().toISOString(),
  };
  if (parsed.data.caption !== undefined) {
    updates.caption = parsed.data.caption;
  }
  if (parsed.data.scheduledAt !== undefined) {
    updates.scheduled_at = parsed.data.scheduledAt;
  }

  const { data: updated, error } = await supabaseUser
    .from('posts')
    .update(updates)
    .eq('id', postId)
    .eq('user_id', user.id)
    .eq('status', 'scheduled')
    .select('id, user_id, caption, media_asset_ids, scheduled_at, status, updated_at')
    .maybeSingle();

  if (error) {
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }
  if (!updated) {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 404);
  }

  return c.json({ post: updated }, 200);
});

postRoutes.delete('/:id', async (c) => {
  const postId = c.req.param('id');
  const user = c.get('user');
  const supabaseUser = c.get('supabaseUser');
  const now = new Date().toISOString();

  const { data: cancelled, error } = await supabaseUser
    .from('posts')
    .update({ status: 'cancelled', updated_at: now })
    .eq('id', postId)
    .eq('user_id', user.id)
    .eq('status', 'scheduled')
    .select('id, status')
    .maybeSingle();

  if (error) {
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }
  if (!cancelled) {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 404);
  }

  await supabaseUser
    .from('post_targets')
    .update({ status: 'cancelled', updated_at: now })
    .eq('post_id', postId)
    .eq('user_id', user.id);

  return c.json({ ok: true, id: cancelled.id, status: cancelled.status }, 200);
});
