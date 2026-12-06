import { Hono } from 'hono';
import { z } from 'zod';
import { AnalyticsRangeSchema, ANALYTICS_SYNC_COOLDOWN_MS, MESSAGES_ID, type Platform } from '@postinger/shared';
import { createSupabaseAdmin } from '@postinger/db';
import { authMiddleware } from '../middleware/auth';
import { workspaceMiddleware } from '../lib/workspace';
import { userRateLimit } from '../middleware/rate-limit';
import { syncWorkspaceAnalytics } from '../cron/analytics-sync';
import type { AppEnv } from '../types';

export const analyticsRoutes = new Hono<AppEnv>();
analyticsRoutes.use('*', authMiddleware);
analyticsRoutes.use('*', workspaceMiddleware);

const platforms = new Set<Platform>(['youtube', 'instagram', 'facebook', 'tiktok', 'threads', 'pinterest']);
const metricKeys = ['views', 'impressions', 'reach', 'likes', 'comments', 'shares', 'saves'] as const;

analyticsRoutes.get('/overview', async (c) => {
  const workspace = c.get('workspace');
  const range = AnalyticsRangeSchema.safeParse(c.req.query('range') ?? '30d');
  const platform = c.req.query('platform');
  const accountId = c.req.query('accountId');
  if (!range.success || (platform && !platforms.has(platform as Platform)) || (accountId && !z.string().uuid().safeParse(accountId).success)) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  const days = Number(range.data.slice(0, -1));
  const to = new Date();
  const from = new Date(to.getTime() - days * 24 * 60 * 60 * 1000);
  const db = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);
  let query = db.from('post_target_analytics').select('*, posts(caption, scheduled_at), post_targets(platform, published_at)').eq('workspace_id', workspace.id).gte('updated_at', from.toISOString());
  if (platform) query = query.eq('platform', platform as Platform);
  if (accountId) query = query.eq('social_account_id', accountId);
  const { data, error } = await query;
  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  const rows = (data ?? []) as any[];
  const totals = { publishedPosts: new Set(rows.map((row) => row.post_id)).size, publishedTargets: rows.length, views: 0, impressions: 0, reach: 0, likes: 0, comments: 0, shares: 0, saves: 0, lastSyncedAt: null as string | null };
  const byPlatform = new Map<string, Record<string, number | string | null>>();
  for (const row of rows) {
    const bucket = byPlatform.get(row.platform) ?? { platform: row.platform, publishedTargets: 0, views: 0, impressions: 0, reach: 0, likes: 0, comments: 0, shares: 0, saves: 0 };
    bucket.publishedTargets = Number(bucket.publishedTargets) + 1;
    for (const key of metricKeys) { if (row[key] !== null && row[key] !== undefined) { totals[key] += Number(row[key]); bucket[key] = Number(bucket[key]) + Number(row[key]); } }
    if (row.fetched_at && (!totals.lastSyncedAt || row.fetched_at > totals.lastSyncedAt)) totals.lastSyncedAt = row.fetched_at;
    byPlatform.set(row.platform, bucket);
  }
  const topPosts = rows.sort((a, b) => metricKeys.reduce((sum, key) => sum + Number(b[key] ?? 0) - Number(a[key] ?? 0), 0)).slice(0, 10);
  return c.json({ range: range.data, from: from.toISOString(), to: to.toISOString(), totals, byPlatform: [...byPlatform.values()], topPosts, syncHealth: { permissionRequired: rows.filter((row) => row.sync_status === 'permission_required').length } });
});

analyticsRoutes.post('/sync', userRateLimit('analytics:sync', 6, 60_000), async (c) => {
  const workspace = c.get('workspace');
  const db = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);
  const { data: recent } = await db.from('post_target_analytics').select('fetched_at').eq('workspace_id', workspace.id).gte('fetched_at', new Date(Date.now() - ANALYTICS_SYNC_COOLDOWN_MS).toISOString()).limit(1);
  if ((recent ?? []).length > 0) return c.json({ error: MESSAGES_ID.ANALYTICS_SYNC_COOLDOWN }, 429);
  const stats = await syncWorkspaceAnalytics(c.env, { workspaceId: workspace.id, limit: 20 });
  return c.json(stats);
});
