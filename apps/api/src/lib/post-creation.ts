import {
  MESSAGES_ID,
  CreatePostSchema,
  mediaRequirementError,
  validateMediaMetadataList,
  validatePlatformOptionsForPost,
  type MediaMetadata,
  type Platform,
} from '@postinger/shared';
import { decryptToken } from './crypto';
import { headTigrisObject } from './tigris';
import { fetchTikTokCreatorInfo, validateTikTokCreatorConstraints } from './tiktok-creator-info';

type DbClient = {
  from: (table: string) => any;
};

type TigrisEnv = {
  TIGRIS_ACCESS_KEY_ID: string;
  TIGRIS_SECRET_ACCESS_KEY: string;
  TIGRIS_BUCKET: string;
  TIGRIS_ENDPOINT?: string;
  TIGRIS_REGION?: string;
  TOKEN_ENCRYPTION_KEY?: string;
};

export type CreateScheduledPostInput = {
  caption: string;
  scheduledAt: string;
  targetAccountIds: string[];
  mediaAssetIds?: string[];
  platformOptions?: unknown;
  publishNow?: boolean;
  mediaMetadata?: { width?: number; height?: number; durationSeconds?: number };
  mediaMetadataList?: Array<{ width?: number; height?: number; durationSeconds?: number }>;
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
    mediaMetadata: input.mediaMetadata,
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
    .select('id, platform, status, encrypted_access_token')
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

  const captionErr = validatePlatformOptionsForPost(caption, platforms, (platformOptions ?? {}) as any);
  if (captionErr) {
    return { ok: false, status: 400, error: captionErr, code: 'INVALID_INPUT' };
  }

  const uniqueMediaIds = [...new Set(mediaAssetIds ?? [])];
  const resolvedAssets: Array<{ id: string; contentType: string; objectKey: string; sizeBytes: number }> = [];

  if (uniqueMediaIds.length > 0) {
    for (const assetId of uniqueMediaIds) {
      const { data: assetRaw, error: assetError } = await db
        .from('media_assets')
        .select('id, user_id, object_key, content_type, size_bytes, status')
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
      resolvedAssets.push({
        id: assetId,
        contentType: (asset as any).content_type,
        objectKey: (asset as any).object_key,
        sizeBytes: Number((asset as any).size_bytes ?? 0) || 0,
      });
    }

    const mediaErr = mediaRequirementError(platforms, resolvedAssets.map((a) => a.contentType));
    if (mediaErr) return { ok: false, status: 400, error: mediaErr, code: 'INVALID_INPUT' };

    const metadataItems: MediaMetadata[] = resolvedAssets.map((asset, idx) => {
      const meta = parsed.data.mediaMetadataList?.[idx] ?? (idx === 0 ? parsed.data.mediaMetadata : undefined);
      return {
        contentType: asset.contentType,
        sizeBytes: asset.sizeBytes,
        width: meta?.width,
        height: meta?.height,
        durationSeconds: meta?.durationSeconds,
      };
    });
    const metaErr = validateMediaMetadataList(platforms, metadataItems);
    if (metaErr) return { ok: false, status: 400, error: metaErr, code: 'INVALID_INPUT' };

    for (const asset of resolvedAssets) {
      let exists: boolean | null;
      try {
        exists = await headTigrisObject({
          accessKeyId: env.TIGRIS_ACCESS_KEY_ID,
          secretAccessKey: env.TIGRIS_SECRET_ACCESS_KEY,
          bucket: env.TIGRIS_BUCKET,
          endpoint: env.TIGRIS_ENDPOINT,
          region: env.TIGRIS_REGION,
          objectKey: asset.objectKey,
        });
      } catch (error) {
        console.error('post-creation Tigris media check failed:', {
          endpoint: env.TIGRIS_ENDPOINT,
          region: env.TIGRIS_REGION,
          bucket: env.TIGRIS_BUCKET,
          objectKey: asset.objectKey,
          error: error instanceof Error ? error.message : String(error),
        });
        exists = null;
      }
      if (exists === null) return { ok: false, status: 500, error: MESSAGES_ID.INTERNAL_ERROR };
      if (exists === false) return { ok: false, status: 400, error: MESSAGES_ID.MEDIA_UPLOAD_INCOMPLETE, code: 'INVALID_INPUT' };
    }
  } else {
    const mediaErr = mediaRequirementError(platforms, null);
    if (mediaErr) return { ok: false, status: 400, error: mediaErr, code: 'INVALID_INPUT' };
  }

  if (platforms.includes('tiktok')) {
    const ttOpts = ((platformOptions as any)?.tiktok ?? {}) as { privacyLevel?: string; disableComment?: boolean; disableDuet?: boolean; disableStitch?: boolean };
    const tokenKey = env.TOKEN_ENCRYPTION_KEY;
    if (!tokenKey) return { ok: false, status: 500, error: MESSAGES_ID.INTERNAL_ERROR };
    const tiktokAccounts = (accounts as any[]).filter((a) => a.platform === 'tiktok');
    for (const account of tiktokAccounts) {
      if (!account.encrypted_access_token) return { ok: false, status: 400, error: MESSAGES_ID.OAUTH_FAILED, code: 'INVALID_INPUT' };
      let creator;
      try {
        const token = await decryptToken(account.encrypted_access_token, tokenKey);
        creator = await fetchTikTokCreatorInfo(token);
      } catch {
        // Fail closed: creator capability query is required at this trust boundary.
        return { ok: false, status: 502, error: MESSAGES_ID.OAUTH_FAILED, code: 'TIKTOK_CREATOR_INFO_UNAVAILABLE' };
      }
      const constraintErr = validateTikTokCreatorConstraints(ttOpts, creator, parsed.data.mediaMetadata?.durationSeconds);
      if (constraintErr) return { ok: false, status: 400, error: constraintErr, code: 'INVALID_INPUT' };
    }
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
    const attachedIds: string[] = [];
    for (const assetId of uniqueMediaIds) {
      const { data: attached } = await adminDb
        .from('media_assets')
        .update({ status: 'attached', attached_post_id: (post as any).id })
        .eq('id', assetId)
        .eq('workspace_id', workspaceId)
        .eq('status', 'pending')
        .select('id')
        .maybeSingle();
      if (!attached) {
        for (const rollbackId of attachedIds) {
          await adminDb
            .from('media_assets')
            .update({ status: 'pending', attached_post_id: null })
            .eq('id', rollbackId)
            .eq('workspace_id', workspaceId);
        }
        await db.from('posts').delete().eq('id', (post as any).id).eq('workspace_id', workspaceId);
        return { ok: false, status: 409, error: MESSAGES_ID.MEDIA_ALREADY_ATTACHED, code: 'INVALID_INPUT' };
      }
      attachedIds.push(assetId);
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
