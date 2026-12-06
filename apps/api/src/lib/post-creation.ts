import { MESSAGES_ID, CreatePostSchema, mediaRequirementError, type Platform } from '@postinger/shared';
import { headTigrisObject } from './tigris';

type DbClient = {
  from: (table: string) => any;
};

type TigrisEnv = {
  TIGRIS_ACCESS_KEY_ID: string;
  TIGRIS_SECRET_ACCESS_KEY: string;
  TIGRIS_BUCKET: string;
  TIGRIS_ENDPOINT?: string;
  TIGRIS_REGION?: string;
};

export type CreateScheduledPostInput = {
  caption: string;
  scheduledAt: string;
  targetAccountIds: string[];
  mediaAssetIds?: string[];
  platformOptions?: unknown;
  publishNow?: boolean;
};

export type CreateScheduledPostResult =
  | { ok: true; post: any; targets: any[] }
  | { ok: false; status: number; error: string; code?: string };

export async function createScheduledPost(params: {
  db: DbClient;
  adminDb: DbClient;
  env: TigrisEnv;
  workspaceId: string;
  userId: string;
  input: CreateScheduledPostInput;
}): Promise<CreateScheduledPostResult> {
  const { db, adminDb, env, workspaceId, userId, input } = params;
  const parsed = CreatePostSchema.safeParse({
    caption: input.caption,
    scheduledAt: input.scheduledAt,
    targetAccountIds: input.targetAccountIds,
    mediaAssetIds: input.mediaAssetIds ?? [],
    platformOptions: input.platformOptions,
    publishNow: input.publishNow ?? false,
  });
  if (!parsed.success) {
    return { ok: false, status: 400, error: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT, code: 'INVALID_INPUT' };
  }

  const {
    caption,
    scheduledAt,
    targetAccountIds,
    mediaAssetIds,
    platformOptions,
  } = parsed.data;

  const uniqueTargetIds = [...new Set(targetAccountIds)];
  const { data: accounts, error: accError } = await db
    .from('social_accounts')
    .select('id, platform, status')
    .eq('workspace_id', workspaceId)
    .in('id', uniqueTargetIds);

  if (accError) return { ok: false, status: 500, error: MESSAGES_ID.INTERNAL_ERROR };
  if (!accounts || accounts.length !== uniqueTargetIds.length) {
    return { ok: false, status: 400, error: MESSAGES_ID.INVALID_INPUT, code: 'INVALID_INPUT' };
  }
  for (const a of accounts as any[]) {
    if (a.status !== 'connected') return { ok: false, status: 400, error: MESSAGES_ID.INVALID_INPUT, code: 'INVALID_INPUT' };
  }

  const platforms = (accounts as any[]).map((a) => a.platform as Platform);

  const optKeys = Object.keys((platformOptions ?? {}) as Record<string, unknown>);
  for (const k of optKeys) {
    if (!platforms.includes(k as Platform)) {
      return { ok: false, status: 400, error: MESSAGES_ID.INVALID_INPUT, code: 'INVALID_INPUT' };
    }
  }
  if (platforms.includes('youtube') && !(platformOptions as any)?.youtube?.title) {
    return { ok: false, status: 400, error: MESSAGES_ID.PLATFORM_OPTIONS_REQUIRED, code: 'INVALID_INPUT' };
  }
  if (platforms.includes('tiktok') && !(platformOptions as any)?.tiktok?.privacyLevel) {
    return { ok: false, status: 400, error: MESSAGES_ID.TIKTOK_PRIVACY_REQUIRED, code: 'INVALID_INPUT' };
  }
  if (platforms.includes('pinterest')) {
    const p = (platformOptions as any)?.pinterest;
    if (!p?.boardId?.trim()) return { ok: false, status: 400, error: MESSAGES_ID.PINTEREST_BOARD_REQUIRED, code: 'INVALID_INPUT' };
    const link = p?.link?.trim() ?? '';
    if (!link) return { ok: false, status: 400, error: MESSAGES_ID.PINTEREST_LINK_REQUIRED, code: 'INVALID_INPUT' };
    try {
      const u = new URL(link);
      if (u.protocol !== 'https:') return { ok: false, status: 400, error: MESSAGES_ID.PINTEREST_LINK_INVALID, code: 'INVALID_INPUT' };
    } catch {
      return { ok: false, status: 400, error: MESSAGES_ID.PINTEREST_LINK_INVALID, code: 'INVALID_INPUT' };
    }
  }

  const uniqueMediaIds = [...new Set(mediaAssetIds ?? [])];
  let mediaContentType: string | null = null;
  let mediaObjectKey: string | null = null;

  if (uniqueMediaIds.length > 0) {
    const assetId = uniqueMediaIds[0]!;
    const { data: assetRaw, error: assetError } = await db
      .from('media_assets')
      .select('id, user_id, object_key, content_type, status')
      .eq('id', assetId)
      .eq('workspace_id', workspaceId)
      .maybeSingle();
    const asset = Array.isArray(assetRaw) ? assetRaw[0] : assetRaw;
    if (assetError) {
      console.error('post-creation media asset lookup failed:', {
        code: (assetError as any).code,
        message: (assetError as any).message,
        assetId,
      });
      return { ok: false, status: 500, error: MESSAGES_ID.INTERNAL_ERROR };
    }
    if (!asset) return { ok: false, status: 400, error: MESSAGES_ID.MEDIA_OWNERSHIP_INVALID, code: 'INVALID_INPUT' };
    if ((asset as any).status !== 'pending') return { ok: false, status: 409, error: MESSAGES_ID.MEDIA_ALREADY_ATTACHED, code: 'INVALID_INPUT' };
    mediaContentType = (asset as any).content_type;
    mediaObjectKey = (asset as any).object_key;

    const mediaErr = mediaRequirementError(platforms, mediaContentType);
    if (mediaErr) return { ok: false, status: 400, error: mediaErr, code: 'INVALID_INPUT' };

    let exists: boolean | null;
    try {
      exists = await headTigrisObject({
        accessKeyId: env.TIGRIS_ACCESS_KEY_ID,
        secretAccessKey: env.TIGRIS_SECRET_ACCESS_KEY,
        bucket: env.TIGRIS_BUCKET,
        endpoint: env.TIGRIS_ENDPOINT,
        region: env.TIGRIS_REGION,
        objectKey: mediaObjectKey!,
      });
    } catch (error) {
      console.error('post-creation Tigris media check failed:', {
        endpoint: env.TIGRIS_ENDPOINT,
        region: env.TIGRIS_REGION,
        bucket: env.TIGRIS_BUCKET,
        objectKey: mediaObjectKey,
        error: error instanceof Error ? error.message : String(error),
      });
      exists = null;
    }
    if (exists === null) return { ok: false, status: 500, error: MESSAGES_ID.INTERNAL_ERROR };
    if (exists === false) return { ok: false, status: 400, error: MESSAGES_ID.MEDIA_UPLOAD_INCOMPLETE, code: 'INVALID_INPUT' };
  } else {
    const mediaErr = mediaRequirementError(platforms, null);
    if (mediaErr) return { ok: false, status: 400, error: mediaErr, code: 'INVALID_INPUT' };
  }

  const { data: post, error: postError } = await db
    .from('posts')
    .insert({
      user_id: userId,
      workspace_id: workspaceId,
      caption,
      media_asset_ids: uniqueMediaIds,
      scheduled_at: scheduledAt,
      status: 'scheduled',
    })
    .select('id, user_id, caption, media_asset_ids, scheduled_at, status, created_at, updated_at')
    .single();

  if (postError || !post) {
    console.error('post-creation insert failed:', {
      code: (postError as any)?.code,
      message: (postError as any)?.message,
      hasMedia: uniqueMediaIds.length > 0,
    });
    return { ok: false, status: 500, error: MESSAGES_ID.INTERNAL_ERROR };
  }

  if (uniqueMediaIds.length > 0) {
    const { data: attached } = await adminDb
      .from('media_assets')
      .update({ status: 'attached', attached_post_id: (post as any).id })
      .eq('id', uniqueMediaIds[0])
      .eq('workspace_id', workspaceId)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();
    if (!attached) {
      await db.from('posts').delete().eq('id', (post as any).id).eq('workspace_id', workspaceId);
      return { ok: false, status: 409, error: MESSAGES_ID.MEDIA_ALREADY_ATTACHED, code: 'INVALID_INPUT' };
    }
  }

  const targetInserts = (accounts as any[]).map((acc) => ({
    post_id: (post as any).id,
    user_id: userId,
    workspace_id: workspaceId,
    social_account_id: acc.id,
    platform: acc.platform,
    status: 'pending' as const,
    platform_options: (platformOptions as any)?.[acc.platform] ?? {},
  }));

  const { data: targets, error: targetsError } = await db
    .from('post_targets')
    .insert(targetInserts)
    .select('id, post_id, social_account_id, platform, status, platform_options, created_at');

  if (targetsError) {
    console.error('post-creation target insert failed:', {
      code: (targetsError as any).code,
      message: (targetsError as any).message,
      postId: (post as any).id,
    });
    if (uniqueMediaIds.length > 0) {
      await adminDb.from('media_assets').update({ status: 'pending', attached_post_id: null }).eq('id', uniqueMediaIds[0]).eq('workspace_id', workspaceId);
    }
    await db.from('posts').delete().eq('id', (post as any).id).eq('workspace_id', workspaceId);
    return { ok: false, status: 500, error: MESSAGES_ID.INTERNAL_ERROR };
  }

  return { ok: true, post, targets: targets ?? [] };
}
