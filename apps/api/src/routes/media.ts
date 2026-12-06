import { Hono } from 'hono';
import { authMiddleware } from '../middleware/auth';
import { workspaceMiddleware } from '../lib/workspace';
import { userRateLimit } from '../middleware/rate-limit';
import { deleteWorkspaceMedia, listWorkspaceMedia } from '../services/media';
import type { AppEnv } from '../types';

export const mediaRoutes = new Hono<AppEnv>();
mediaRoutes.use('*', authMiddleware);
mediaRoutes.use('*', workspaceMiddleware);

mediaRoutes.get('/', async (c) => {
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');
  const result = await listWorkspaceMedia({
    db: supabaseUser,
    env: c.env,
    workspaceId: workspace.id,
  });

  if (!result.ok) {
    return c.json({ error: result.message }, result.status as any);
  }
  return c.json({ items: result.items }, 200);
});

mediaRoutes.delete('/:id', userRateLimit('media:delete', 30, 60_000), async (c) => {
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');
  const id = c.req.param('id');

  const result = await deleteWorkspaceMedia({
    db: supabaseUser,
    env: c.env,
    workspaceId: workspace.id,
    mediaId: id,
  });

  if (!result.ok) {
    return c.json({ error: result.message }, result.status as any);
  }
  return c.json({ ok: true }, 200);
});
