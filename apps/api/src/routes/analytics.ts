import { Hono } from 'hono';
import { createSupabaseAdmin } from '@jadwaloka/db';
import { authMiddleware } from '../middleware/auth';
import { workspaceMiddleware } from '../lib/workspace';
import { userRateLimit } from '../middleware/rate-limit';
import {
  getWorkspaceAnalyticsOverview,
  triggerWorkspaceAnalyticsSync,
} from '../services/analytics';
import type { AppEnv } from '../types';

export const analyticsRoutes = new Hono<AppEnv>();
analyticsRoutes.use('*', authMiddleware);
analyticsRoutes.use('*', workspaceMiddleware);

analyticsRoutes.get('/overview', async (c) => {
  const workspace = c.get('workspace');
  const db = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);
  const result = await getWorkspaceAnalyticsOverview({
    db,
    workspaceId: workspace.id,
    range: c.req.query('range') ?? null,
    platform: c.req.query('platform') ?? null,
    accountId: c.req.query('accountId') ?? null,
  });

  if (!result.ok) {
    return c.json({ error: result.message }, result.status as any);
  }
  return c.json(result.data);
});

analyticsRoutes.post('/sync', userRateLimit('analytics:sync', 6, 60_000), async (c) => {
  const workspace = c.get('workspace');
  const db = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);
  const result = await triggerWorkspaceAnalyticsSync({
    db,
    env: c.env,
    workspaceId: workspace.id,
  });

  if (!result.ok) {
    return c.json({ error: result.message }, result.status as any);
  }
  return c.json(result.stats);
});
