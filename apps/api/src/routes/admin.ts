import { Hono } from 'hono';
import { z } from 'zod';
import {
  DAILY_PUBLISH_LIMITS,
  FREE_TIER_QUOTAS,
  MESSAGES_ID,
  PHASE1_PLATFORMS,
  PLATFORM_LABELS,
} from '@postinger/shared';
import { authMiddleware, adminMiddleware } from '../middleware/auth';
import { userRateLimit } from '../middleware/rate-limit';
import type { AppEnv } from '../types';

const POST_STATUSES = ['scheduled', 'processing', 'published', 'partial_failed', 'failed', 'cancelled'] as const;

const adminPostsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  status: z.enum(POST_STATUSES).optional(),
  platform: z.enum(PHASE1_PLATFORMS).optional(),
  userId: z.string().uuid().optional(),
});

const adminUsersQuerySchema = z.object({
  q: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export const adminRoutes = new Hono<AppEnv>();
adminRoutes.use('*', authMiddleware, adminMiddleware, userRateLimit('admin', 120, 60_000));

adminRoutes.get('/stats', async (c) => {
  const db = c.get('supabaseAdmin');
  const { data, error } = await db.rpc('get_admin_stats');
  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  return c.json({
    stats: data,
    limits: {
      platforms: PHASE1_PLATFORMS,
      platformLabels: PLATFORM_LABELS,
      maxAccountsPerPlatform: FREE_TIER_QUOTAS.maxAccountsPerPlatform,
      dailyPublishLimits: DAILY_PUBLISH_LIMITS,
      maxScheduledPostsPerMonth: FREE_TIER_QUOTAS.maxScheduledPostsPerMonth,
    },
  });
});

adminRoutes.get('/users', async (c) => {
  const parsed = adminUsersQuerySchema.safeParse({
    q: c.req.query('q') || undefined,
    limit: c.req.query('limit'),
    offset: c.req.query('offset'),
  });
  if (!parsed.success) {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  }

  const db = c.get('supabaseAdmin');
  const q = (parsed.data.q ?? '').replace(/[(),]/g, '');
  const { limit, offset } = parsed.data;

  let query = db
    .from('profiles')
    .select('id, email, full_name, role, created_at', { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);
  if (q) query = query.or(`email.ilike.%${q}%,full_name.ilike.%${q}%`);

  const { data, error, count } = await query;
  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);

  const users = data ?? [];
  const total = count ?? users.length;
  return c.json({
    users,
    total,
    limit,
    offset,
    hasMore: offset + users.length < total,
  });
});

adminRoutes.get('/posts', async (c) => {
  const parsed = adminPostsQuerySchema.safeParse({
    limit: c.req.query('limit'),
    offset: c.req.query('offset'),
    status: c.req.query('status') || undefined,
    platform: c.req.query('platform') || undefined,
    userId: c.req.query('userId') || undefined,
  });
  if (!parsed.success) {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  }

  const db = c.get('supabaseAdmin');
  const { limit, offset, status, platform, userId } = parsed.data;

  const { data: idRows, error: rpcError } = await db.rpc('admin_list_post_ids', {
    p_status: status ?? null,
    p_platform: platform ?? null,
    p_user_id: userId ?? null,
    p_limit: limit,
    p_offset: offset,
  });
  if (rpcError) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);

  const rows = idRows ?? [];
  const total = Number(rows[0]?.total_count ?? 0);
  const postIds = rows
    .map((row) => row.post_id)
    .filter((id): id is string => typeof id === 'string' && id.length > 0);

  if (postIds.length === 0) {
    return c.json({
      posts: [],
      total,
      limit,
      offset,
      hasMore: false,
    });
  }

  const { data, error } = await db
    .from('posts')
    .select('id, user_id, caption, scheduled_at, status, created_at, finalized_at, post_targets(id, platform, status, attempts, last_error, social_accounts(id, platform, platform_account_id, account_name, avatar_url, status))')
    .in('id', postIds)
    .order('created_at', { ascending: false });

  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);

  const posts = data ?? [];
  return c.json({
    posts,
    total,
    limit,
    offset,
    hasMore: offset + posts.length < total,
  });
});

adminRoutes.post('/posts/:id/retry', async (c) => {
  const db = c.get('supabaseAdmin');
  const postId = c.req.param('id');
  const { data: post } = await db.from('posts').select('id, status, media_asset_ids').eq('id', postId).maybeSingle();
  if (!post) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 404);
  if (!['failed', 'partial_failed'].includes(post.status)) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 409);

  const mediaId = (post.media_asset_ids ?? [])[0];
  if (mediaId) {
    const { data: asset } = await db.from('media_assets').select('id, status').eq('id', mediaId).maybeSingle();
    if (!asset || asset.status === 'deleted') return c.json({ error: MESSAGES_ID.MEDIA_EXPIRED }, 409);
  }

  const { data: failed } = await db.from('post_targets').select('id').eq('post_id', postId).eq('status', 'failed');
  const failedIds = (failed ?? []).map((t: { id: string }) => t.id);
  if (failedIds.length > 0) {
    await db
      .from('post_targets')
      .update({
        status: 'pending',
        attempts: 0,
        next_retry_at: new Date().toISOString(),
        locked_at: null,
        last_error: null,
        updated_at: new Date().toISOString(),
      })
      .in('id', failedIds);
  }
  await db
    .from('posts')
    .update({ status: 'processing', finalized_at: null, failure_notified_at: null, updated_at: new Date().toISOString() })
    .eq('id', postId);
  return c.json({ reset: failedIds.length });
});

adminRoutes.get('/logs', async (c) => {
  const db = c.get('supabaseAdmin');
  const type = c.req.query('type');
  const limit = Math.min(Math.max(Number(c.req.query('limit') ?? 50) || 50, 1), 100);
  if (type !== 'email' && type !== 'publish') return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  if (type === 'email') {
    const { data, error } = await db
      .from('email_logs')
      .select('id, recipient, template_name, subject, status, provider_message_id, error_message, created_at')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
    return c.json({ logs: data ?? [] });
  }

  const { data, error } = await db
    .from('publish_logs')
    .select('id, post_id, post_target_id, platform, status, attempt, response_code, error_message, created_at')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  return c.json({ logs: data ?? [] });
});

adminRoutes.get('/publisher-status', async (c) => {
  const db = c.get('supabaseAdmin');
  const [latestRes, healthRes] = await Promise.all([
    db
      .from('publish_logs')
      .select('id, created_at, status, platform, post_id, post_target_id, attempt, error_message')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    db.rpc('get_admin_publisher_health'),
  ]);

  if (latestRes.error || healthRes.error) {
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }

  const health = healthRes.data ?? {
    pending_due_targets: 0,
    stale_processing_targets: 0,
    failed_targets: 0,
    published_24h: 0,
    failed_24h: 0,
    failed_by_platform: {},
  };

  return c.json({
    lastPublishLog: latestRes.data ?? null,
    health,
    failedTargets: health.failed_targets ?? 0,
    pendingDueTargets: health.pending_due_targets ?? 0,
    checkedAt: new Date().toISOString(),
  });
});
