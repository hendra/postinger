import { Hono } from 'hono';
import { MESSAGES_ID } from '@postinger/shared';
import { authMiddleware } from '../middleware/auth';
import { workspaceMiddleware } from '../lib/workspace';
import { userRateLimit } from '../middleware/rate-limit';
import { deleteWorkspaceMedia, importWorkspaceMediaFromUrl, presignWorkspaceUpload } from '../services/media';
import type { AppEnv } from '../types';

export const uploadRoutes = new Hono<AppEnv>();

uploadRoutes.use('*', authMiddleware);
uploadRoutes.use('*', workspaceMiddleware);

uploadRoutes.post('/presign', userRateLimit('uploads:presign', 30, 60_000), async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');

  const result = await presignWorkspaceUpload({
    db: supabaseUser,
    env: c.env,
    workspaceId: workspace.id,
    userId: user.id,
    input: rawBody,
  });

  if (!result.ok) {
    return c.json({ error: result.message }, result.status as any);
  }

  return c.json(
    {
      asset: result.asset,
      uploadUrl: result.uploadUrl,
      publicUrl: result.publicUrl,
      expiresIn: result.expiresIn,
    },
    201
  );
});

uploadRoutes.post('/from-url', userRateLimit('uploads:from-url', 30, 60_000), async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');

  const result = await importWorkspaceMediaFromUrl({
    db: supabaseUser,
    env: c.env,
    workspaceId: workspace.id,
    userId: user.id,
    input: rawBody,
  });

  if (!result.ok) {
    return c.json({ error: result.message }, result.status as any);
  }

  return c.json({ asset: result.asset }, 201);
});

// DELETE /pending - clean up unattached uploads so the user can upload again.
uploadRoutes.delete('/pending', async (c) => {
  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');
  const env = c.env;

  const { data, error } = await supabaseUser
    .from('media_assets')
    .select('id, object_key')
    .eq('workspace_id', workspace.id)
    .in('status', ['pending', 'deleting']);

  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  const items = data ?? [];
  if (items.length === 0) return c.json({ deleted: 0 });

  let deletedCount = 0;
  for (const item of items) {
    const result = await deleteWorkspaceMedia({
      db: supabaseUser,
      env,
      workspaceId: workspace.id,
      mediaId: item.id,
    });
    if (!result.ok) return c.json({ error: result.message, deleted: deletedCount }, result.status as any);
    deletedCount++;
  }
  return c.json({ deleted: deletedCount });
});
