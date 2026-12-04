import { Hono } from 'hono';
import { MESSAGES_ID, PresignUploadSchema, FREE_TIER_QUOTAS } from '@postinger/shared';
import { createPresignedPutUrl } from '../lib/tigris';
import { authMiddleware } from '../middleware/auth';
import type { AppEnv } from '../types';

const PRESIGN_EXPIRES_SECONDS = 300;

function sanitizeFilename(filename: string): string {
  const base = filename.split(/[/\\]/).pop() ?? 'upload';
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100);
  return cleaned || 'upload';
}

export const uploadRoutes = new Hono<AppEnv>();

uploadRoutes.use('*', authMiddleware);

uploadRoutes.post('/presign', async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const parsed = PresignUploadSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT },
      400
    );
  }

  const user = c.get('user');
  const supabaseUser = c.get('supabaseUser');

  // Check pending upload quota
  const { count: pendingCount, error: pendingError } = await supabaseUser
    .from('media_assets')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', user.id)
    .eq('status', 'pending');

  if (pendingError) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  if ((pendingCount ?? 0) >= FREE_TIER_QUOTAS.maxUploadsPending) {
    return c.json({ error: MESSAGES_ID.QUOTA_UPLOADS_EXCEEDED }, 429);
  }

  const { filename, contentType, sizeBytes } = parsed.data;

  const objectKey = `uploads/${user.id}/${crypto.randomUUID()}-${sanitizeFilename(filename)}`;

  const { data: asset, error: insertError } = await supabaseUser
    .from('media_assets')
    .insert({
      user_id: user.id,
      object_key: objectKey,
      content_type: contentType,
      size_bytes: sizeBytes,
      status: 'pending',
    })
    .select('id, user_id, object_key, content_type, size_bytes, status, created_at')
    .single();

  if (insertError || !asset) {
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }

  const uploadUrl = await createPresignedPutUrl({
    endpoint: c.env.TIGRIS_ENDPOINT,
    region: c.env.TIGRIS_REGION,
    accessKeyId: c.env.TIGRIS_ACCESS_KEY_ID,
    secretAccessKey: c.env.TIGRIS_SECRET_ACCESS_KEY,
    bucket: c.env.TIGRIS_BUCKET,
    objectKey,
    contentType,
    expiresIn: PRESIGN_EXPIRES_SECONDS,
  });

  const publicBase = (c.env.MEDIA_PUBLIC_BASE_URL ?? 'https://media.postinger.id').replace(
    /\/$/,
    ''
  );

  return c.json(
    {
      asset,
      uploadUrl,
      publicUrl: `${publicBase}/${objectKey}`,
      expiresIn: PRESIGN_EXPIRES_SECONDS,
    },
    201
  );
});
