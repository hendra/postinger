import { Hono } from 'hono';
import { MESSAGES_ID } from '@postinger/shared';
import { createPresignedGetUrl, deleteTigrisObject } from '../lib/tigris';
import { authMiddleware } from '../middleware/auth';
import { workspaceMiddleware } from '../lib/workspace';
import { userRateLimit } from '../middleware/rate-limit';
import type { AppEnv } from '../types';

export const mediaRoutes = new Hono<AppEnv>();
mediaRoutes.use('*', authMiddleware);
mediaRoutes.use('*', workspaceMiddleware);

const SELECT = 'id, user_id, object_key, content_type, size_bytes, status, attached_post_id, created_at';

mediaRoutes.get('/', async (c) => {
  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');
  const { data, error } = await supabaseUser
    .from('media_assets')
    .select(SELECT)
    .eq('workspace_id', workspace.id)
    .neq('status', 'deleted')
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) {
    console.error('GET /v1/media failed:', error);
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }

  const items = await Promise.all((data ?? []).map(async (row: any) => {
    let previewUrl: string | null = null;
    try {
      previewUrl = await createPresignedGetUrl({
        endpoint: c.env.TIGRIS_ENDPOINT,
        region: c.env.TIGRIS_REGION,
        accessKeyId: c.env.TIGRIS_ACCESS_KEY_ID,
        secretAccessKey: c.env.TIGRIS_SECRET_ACCESS_KEY,
        bucket: c.env.TIGRIS_BUCKET,
        objectKey: row.object_key,
        contentType: row.content_type,
      }, 300);
    } catch (e) {
      // preview is best-effort; metadata remains useful
      console.warn('media preview presign failed', { id: row.id });
    }
    return { ...row, previewUrl };
  }));

  return c.json({ items }, 200);
});

mediaRoutes.delete('/:id', userRateLimit('media:delete', 30, 60_000), async (c) => {
  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');
  const id = c.req.param('id');

  const { data: asset, error: findError } = await supabaseUser
    .from('media_assets')
    .select('id, object_key, status')
    .eq('id', id)
    .eq('workspace_id', workspace.id)
    .maybeSingle();
  if (findError) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  if (!asset) return c.json({ error: 'Media tidak ditemukan.' }, 404);
  if ((asset as any).status !== 'pending') {
    return c.json({ error: 'Hanya media yang belum dipakai yang bisa dihapus.' }, 409);
  }

  // Best-effort object cleanup first? No: DB is source of truth; do best-effort after marking/deleting DB row.
  const { data: deleted, error: delError } = await supabaseUser
    .from('media_assets')
    .delete()
    .eq('id', id)
    .eq('workspace_id', workspace.id)
    .eq('status', 'pending')
    .select('id, object_key')
    .maybeSingle();
  if (delError) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  if (!deleted) return c.json({ error: 'Media tidak bisa dihapus.' }, 409);

  try {
    await deleteTigrisObject({
      accessKeyId: c.env.TIGRIS_ACCESS_KEY_ID,
      secretAccessKey: c.env.TIGRIS_SECRET_ACCESS_KEY,
      bucket: c.env.TIGRIS_BUCKET,
      endpoint: c.env.TIGRIS_ENDPOINT,
      region: c.env.TIGRIS_REGION,
      objectKey: (deleted as any).object_key,
    });
  } catch (e) {
    console.warn('media object cleanup failed', { id });
  }

  return c.json({ ok: true }, 200);
});
