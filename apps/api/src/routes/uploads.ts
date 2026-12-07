import { Hono } from 'hono';
import { MESSAGES_ID } from '@postinger/shared';
import { deleteTigrisObject } from '../lib/tigris';
import { authMiddleware } from '../middleware/auth';
import { workspaceMiddleware } from '../lib/workspace';
import { userRateLimit } from '../middleware/rate-limit';
import { importWorkspaceMediaFromUrl, presignWorkspaceUpload } from '../services/media';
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
    .eq('status', 'pending');

  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  const items = data ?? [];
  if (items.length === 0) return c.json({ deleted: 0 });

  // Best-effort object cleanup; DB cleanup is the source of truth for quota.
  await Promise.allSettled(
    items.map((item) =>
      deleteTigrisObject({
        accessKeyId: env.TIGRIS_ACCESS_KEY_ID,
        secretAccessKey: env.TIGRIS_SECRET_ACCESS_KEY,
        bucket: env.TIGRIS_BUCKET,
        endpoint: env.TIGRIS_ENDPOINT,
        region: env.TIGRIS_REGION,
        objectKey: item.object_key,
      })
    )
  );

  const { error: delError } = await supabaseUser
    .from('media_assets')
    .delete()
    .eq('workspace_id', workspace.id)
    .eq('status', 'pending');

  if (delError) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  return c.json({ deleted: items.length });
});
