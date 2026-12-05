import { Hono } from 'hono';
import { authMiddleware, adminMiddleware } from '../middleware/auth';
import { userRateLimit } from '../middleware/rate-limit';
import { MESSAGES_ID } from '@postinger/shared';
import { createSupabaseAdmin } from '@postinger/db';
import type { AppEnv } from '../types';

export const adminRoutes = new Hono<AppEnv>();
adminRoutes.use('*', authMiddleware, adminMiddleware, userRateLimit('admin', 120, 60_000));

adminRoutes.get('/stats', async (c) => {
  const db = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);
  const { data, error } = await db.rpc('get_admin_stats');
  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  return c.json({ stats: data });
});

adminRoutes.get('/users', async (c) => {
  const db = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);
  const q = (c.req.query('q') ?? '').replace(/[(),]/g, '');
  const limit = Math.min(Number(c.req.query('limit') ?? 20), 100);
  const offset = Math.max(Number(c.req.query('offset') ?? 0), 0);
  let query = db.from('profiles').select('id, email, full_name, role, created_at').order('created_at', { ascending: false }).range(offset, offset + limit - 1);
  if (q) query = query.or(`email.ilike.%${q}%,full_name.ilike.%${q}%`);
  const { data, error } = await query;
  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  return c.json({ users: data ?? [] });
});

adminRoutes.get('/posts', async (c) => {
  const db = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);
  const limit = Math.min(Number(c.req.query('limit') ?? 20), 100);
  const offset = Math.max(Number(c.req.query('offset') ?? 0), 0);
  const status = c.req.query('status');
  const platform = c.req.query('platform');
  const userId = c.req.query('userId');
  let query = db.from('posts').select('id, user_id, caption, scheduled_at, status, created_at, finalized_at, post_targets(id, platform, status, attempts, last_error, social_accounts(id, platform, platform_account_id, account_name, avatar_url, status))').order('created_at', { ascending: false }).range(offset, offset + limit - 1);
  if (status) query = query.eq('status', status as any);
  if (userId) query = query.eq('user_id', userId);
  const { data, error } = await query;
  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  let items = data ?? [];
  if (platform) items = items.filter((p: any) => (p.post_targets ?? []).some((t: any) => t.platform === platform));
  return c.json({ posts: items });
});

adminRoutes.post('/posts/:id/retry', async (c) => {
  const db = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);
  const postId = c.req.param('id');
  const { data: post } = await db.from('posts').select('id, status, media_asset_ids').eq('id', postId).maybeSingle();
  if (!post) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 404);
  if (!['failed','partial_failed'].includes(post.status)) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 409);

  const mediaId = (post.media_asset_ids ?? [])[0];
  if (mediaId) {
    const { data: asset } = await db.from('media_assets').select('id, status').eq('id', mediaId).maybeSingle();
    if (!asset || asset.status === 'deleted') return c.json({ error: MESSAGES_ID.MEDIA_EXPIRED }, 409);
  }

  const { data: failed } = await db.from('post_targets').select('id').eq('post_id', postId).eq('status', 'failed');
  const failedIds = (failed ?? []).map((t: any) => t.id);
  if (failedIds.length > 0) {
    await db.from('post_targets').update({ status: 'pending', attempts: 0, next_retry_at: new Date().toISOString(), locked_at: null, last_error: null, updated_at: new Date().toISOString() }).in('id', failedIds);
  }
  await db.from('posts').update({ status: 'processing', finalized_at: null, failure_notified_at: null, updated_at: new Date().toISOString() }).eq('id', postId);
  return c.json({ reset: failedIds.length });
});

adminRoutes.get('/logs', async (c) => {
  const db = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);
  const type = c.req.query('type');
  const limit = Math.min(Number(c.req.query('limit') ?? 50), 100);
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
  const db = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);
  const [latest, failed, pendingDue] = await Promise.all([
    db.from('publish_logs').select('id, created_at, status, platform, post_id, post_target_id, attempt, error_message').order('created_at', { ascending: false }).limit(1).maybeSingle(),
    db.from('post_targets').select('id', { count: 'exact', head: true }).eq('status', 'failed'),
    db.from('post_targets').select('id', { count: 'exact', head: true }).eq('status', 'pending').lte('next_retry_at', new Date().toISOString()),
  ]);
  return c.json({
    lastPublishLog: latest.data ?? null,
    failedTargets: failed.count ?? 0,
    pendingDueTargets: pendingDue.count ?? 0,
    checkedAt: new Date().toISOString(),
  });
});
