import {
  MESSAGES_ID,
  CreateDraftSchema,
  CreatePostSchema,
  PlatformOptionsSchema,
  getPlanDefinition,
  isPlatformAvailable,
  mediaRequirementError,
  validateMediaMetadataList,
  validatePlatformOptionsForPost,
  validatePublishingModeMedia,
  type MediaMetadata,
  type PlanId,
  type Platform,
} from '@jadwaloka/shared';
import { decryptToken } from './crypto';
import {
  checkPublicationScheduleQuotas,
  getBillingPublishableAccountIds,
  releaseDailyPostSlot,
  releasePublicationQuotaSlots,
  reserveDailyPostSlot,
  reservePublicationQuotaSlots,
  resolveWorkspacePlanAndTimezone,
  resolveWorkspaceUsageDate,
} from './plans';
import { headTigrisObject } from './tigris';
import { fetchTikTokCreatorInfo, validateTikTokCreatorConstraints } from './tiktok-creator-info';
import { computePublishingConsentFingerprint, platformsRequiringPublishingConsent, readConsentMediaVersions, validatePublishingConsentPayload, type PublishingConsentMap } from './publishing-consent';
import { isPublishingDisabledInStaging, STAGING_PUBLISHING_DISABLED_MESSAGE } from './publishing-environment';

export type DbClient = {
  from: (table: string) => any;
  rpc?: (...args: any[]) => any;
};

export type TigrisEnv = {
  API_PUBLIC_URL?: string;
  POSTHOG_ENVIRONMENT?: string;
  TIGRIS_ACCESS_KEY_ID: string;
  TIGRIS_SECRET_ACCESS_KEY: string;
  TIGRIS_BUCKET: string;
  TIGRIS_ENDPOINT?: string;
  TIGRIS_REGION?: string;
  TOKEN_ENCRYPTION_KEY?: string;
};

export type MediaMetadataItemInput = {
  width?: number;
  height?: number;
  durationSeconds?: number;
};

export type CreateScheduledPostInput = {
  caption: string;
  scheduledAt: string;
  targetAccountIds: string[];
  mediaAssetIds?: string[];
  platformOptions?: unknown;
  publishNow?: boolean;
  mediaMetadata?: MediaMetadataItemInput;
  mediaMetadataList?: MediaMetadataItemInput[];
  publishingConsent?: unknown;
  publishingConsentTrusted?: boolean;
  publishingConsentUserId?: string | null;
};

export type CreateDraftPostInput = {
  caption?: string;
  scheduledAt?: string | null;
  targetAccountIds?: string[];
  mediaAssetIds?: string[];
  platformOptions?: unknown;
  mediaMetadata?: MediaMetadataItemInput;
  mediaMetadataList?: MediaMetadataItemInput[];
};

export type PostCreationResult =
  | { ok: true; post: any; targets: any[] }
  | { ok: false; status: number; error: string; code?: string };

export type CreateScheduledPostResult = PostCreationResult;
export type CreateDraftPostResult = PostCreationResult;

export type ValidatePublishablePostResult =
  | {
      ok: true;
      accounts: any[];
      platforms: Platform[];
      uniqueMediaIds: string[];
    }
  | { ok: false; status: number; error: string; code?: string };

const POST_RETURNING_FIELDS =
  'id, user_id, caption, media_asset_ids, scheduled_at, status, platform_options, submitted_by, submitted_at, reviewed_by, reviewed_at, rejection_reason, created_at, updated_at';

export async function validatePendingMediaAssets(params: {
  db: DbClient;
  workspaceId: string;
  assetIds: string[];
}): Promise<{ ok: true } | { ok: false; status: number; error: string; code?: string }> {
  const { db, workspaceId, assetIds } = params;
  for (const assetId of assetIds) {
    const { data: assetRaw, error: assetError } = await db
      .from('media_assets')
      .select('id, status')
      .eq('id', assetId)
      .eq('workspace_id', workspaceId)
      .maybeSingle();
    const asset = Array.isArray(assetRaw) ? assetRaw[0] : assetRaw;
    if (assetError) {
      return { ok: false, status: 500, error: MESSAGES_ID.INTERNAL_ERROR };
    }
    if (!asset) {
      return { ok: false, status: 400, error: MESSAGES_ID.MEDIA_OWNERSHIP_INVALID, code: 'INVALID_INPUT' };
    }
    const status = (asset as any).status as string;
    // Reuse is allowed: attached media may be referenced by multiple posts in the same workspace.
    // Only pending/attached assets are attachable; deleting/deleted are not.
    if (status !== 'pending' && status !== 'attached') {
      return { ok: false, status: 409, error: MESSAGES_ID.MEDIA_ALREADY_ATTACHED, code: 'INVALID_INPUT' };
    }
  }
  return { ok: true };
}

export async function rollbackAttachedMediaAssets(params: {
  adminDb: DbClient;
  workspaceId: string;
  assetIds: string[];
  excludePostId?: string;
}): Promise<void> {
  const { adminDb, workspaceId, assetIds, excludePostId } = params;
  const uniqueIds = [...new Set(assetIds)];
  if (uniqueIds.length === 0) return;

  // Only revert assets that are no longer referenced by any post.
  // Reused media (referenced by another post) must remain attached.
  const filterExpr = uniqueIds.map((id) => `media_asset_ids.cs.{${id}}`).join(',');
  const { data: refs, error: refsError } = await adminDb
    .from('posts')
    .select('id, media_asset_ids')
    .eq('workspace_id', workspaceId)
    .or(filterExpr);

  if (refsError) {
    console.error('rollbackAttachedMediaAssets ref lookup failed; skipping revert to avoid detaching reused media:', refsError);
    return;
  }

  const referenced = new Set<string>();
  for (const row of (refs ?? []) as Array<{ id?: string; media_asset_ids?: string[] }>) {
    if (excludePostId && row.id === excludePostId) continue;
    for (const id of row.media_asset_ids ?? []) referenced.add(id);
  }

  for (const assetId of uniqueIds) {
    if (referenced.has(assetId)) continue;
    await adminDb
      .from('media_assets')
      .update({ status: 'pending', attached_post_id: null })
      .eq('id', assetId)
      .eq('workspace_id', workspaceId)
      .eq('status', 'attached');
  }
}

export async function attachMediaAssets(params: {
  adminDb: DbClient;
  workspaceId: string;
  postId: string;
  assetIds: string[];
}): Promise<{ ok: true; attachedIds: string[] } | { ok: false }> {
  const { adminDb, workspaceId, postId, assetIds } = params;
  const claimedPendingIds: string[] = [];
  for (const assetId of assetIds) {
    const { data: attached } = await adminDb
      .from('media_assets')
      .update({ status: 'attached', attached_post_id: postId })
      .eq('id', assetId)
      .eq('workspace_id', workspaceId)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();
    if (attached) {
      claimedPendingIds.push(assetId);
      continue;
    }

    // Reuse path: media already attached/referenced by another post in same workspace.
    const { data: existingRaw } = await adminDb
      .from('media_assets')
      .select('id, status')
      .eq('id', assetId)
      .eq('workspace_id', workspaceId)
      .maybeSingle();
    const existing = Array.isArray(existingRaw) ? existingRaw[0] : existingRaw;
    if (!existing || (existing as any).status !== 'attached') {
      await rollbackAttachedMediaAssets({ adminDb, workspaceId, assetIds: claimedPendingIds, excludePostId: postId });
      return { ok: false };
    }
    // Already attached (reused) - keep its current state.
  }
  // Return only IDs we transitioned pending->attached so callers can roll back safely.
  return { ok: true, attachedIds: claimedPendingIds };
}

/**
 * Shared strict validation for posts entering publishable states
 * (`createScheduledPost`, `submitWorkspacePost`, `approveWorkspacePost`).
 */
export async function validatePublishablePost(params: {
  db: DbClient;
  adminDb?: DbClient;
  env: TigrisEnv;
  workspaceId: string;
  caption: string;
  targetAccountIds: string[];
  mediaAssetIds?: string[];
  platformOptions?: unknown;
  mediaMetadata?: MediaMetadataItemInput;
  mediaMetadataList?: MediaMetadataItemInput[];
  existingPostId?: string;
  existingMediaIds?: string[];
  allowExtraPlatformOptions?: boolean;
  validatePlatformOptionsSchema?: boolean;
}): Promise<ValidatePublishablePostResult> {
  const {
    db,
    adminDb,
    env,
    workspaceId,
    caption,
    targetAccountIds,
    mediaAssetIds,
    platformOptions,
    mediaMetadata,
    mediaMetadataList,
    existingPostId,
    existingMediaIds,
    allowExtraPlatformOptions = false,
    validatePlatformOptionsSchema = false,
  } = params;

  if (!caption.trim()) {
    // Story captions are optional; validated after target platforms are known.
  }

  const uniqueTargetIds = [...new Set(targetAccountIds)];
  if (uniqueTargetIds.length === 0) {
    return { ok: false, status: 400, error: MESSAGES_ID.TARGET_ACCOUNTS_REQUIRED, code: 'INVALID_INPUT' };
  }

  let normalizedOptions: Record<string, unknown> = (platformOptions ?? {}) as Record<string, unknown>;
  if (validatePlatformOptionsSchema) {
    const parsedOpts = PlatformOptionsSchema.safeParse(normalizedOptions);
    if (!parsedOpts.success) {
      return {
        ok: false,
        status: 400,
        error: parsedOpts.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT,
        code: 'INVALID_INPUT',
      };
    }
    normalizedOptions = parsedOpts.data as Record<string, unknown>;
  }

  const accountClient = adminDb ?? db;
  const { data: accounts, error: accError } = await accountClient
    .from('social_accounts')
    .select('id, platform, status, encrypted_access_token')
    .eq('workspace_id', workspaceId)
    .in('id', uniqueTargetIds);

  if (accError) return { ok: false, status: 500, error: MESSAGES_ID.INTERNAL_ERROR };
  if (!accounts || accounts.length !== uniqueTargetIds.length) {
    return { ok: false, status: 400, error: MESSAGES_ID.INVALID_INPUT, code: 'INVALID_INPUT' };
  }
  for (const a of accounts as any[]) {
    if (a.status !== 'connected') {
      return { ok: false, status: 400, error: MESSAGES_ID.INVALID_INPUT, code: 'INVALID_INPUT' };
    }
  }

  const platforms = (accounts as any[]).map((a) => a.platform as Platform);

  // D13: accounts above the current total/per-platform entitlement cannot publish.
  const publishableAccountIds = await getBillingPublishableAccountIds(accountClient, workspaceId);
  if (publishableAccountIds) {
    for (const account of accounts as any[]) {
      if (!publishableAccountIds.has(account.id)) {
        return {
          ok: false,
          status: 409,
          error: MESSAGES_ID.QUOTA_SOCIAL_PLATFORM_EXCEEDED,
          code: 'ENTITLEMENT_EXCEEDED',
        };
      }
    }
  }

  const rawOptions = (normalizedOptions as Record<string, any>) ?? {};
  const allStoryMode = platforms.length > 0 && platforms.every((p) => rawOptions[p]?.mode === 'story');
  if (!caption.trim() && !allStoryMode) {
    return { ok: false, status: 400, error: MESSAGES_ID.CAPTION_REQUIRED, code: 'INVALID_INPUT' };
  }

  if (!allowExtraPlatformOptions) {
    const optKeys = Object.keys(normalizedOptions);
    for (const k of optKeys) {
      if (!platforms.includes(k as Platform)) {
        return { ok: false, status: 400, error: MESSAGES_ID.INVALID_INPUT, code: 'INVALID_INPUT' };
      }
    }
  }

  if (platforms.includes('youtube') && !(normalizedOptions as any)?.youtube?.title) {
    return { ok: false, status: 400, error: MESSAGES_ID.PLATFORM_OPTIONS_REQUIRED, code: 'INVALID_INPUT' };
  }
  if (platforms.includes('tiktok') && !(normalizedOptions as any)?.tiktok?.privacyLevel) {
    return { ok: false, status: 400, error: MESSAGES_ID.TIKTOK_PRIVACY_REQUIRED, code: 'INVALID_INPUT' };
  }
  if (platforms.includes('pinterest')) {
    const p = (normalizedOptions as any)?.pinterest;
    if (!p?.boardId?.trim()) {
      return { ok: false, status: 400, error: MESSAGES_ID.PINTEREST_BOARD_REQUIRED, code: 'INVALID_INPUT' };
    }
    const link = p?.link?.trim() ?? '';
    if (!link) {
      return { ok: false, status: 400, error: MESSAGES_ID.PINTEREST_LINK_REQUIRED, code: 'INVALID_INPUT' };
    }
    try {
      const u = new URL(link);
      if (u.protocol !== 'https:') {
        return { ok: false, status: 400, error: MESSAGES_ID.PINTEREST_LINK_INVALID, code: 'INVALID_INPUT' };
      }
    } catch {
      return { ok: false, status: 400, error: MESSAGES_ID.PINTEREST_LINK_INVALID, code: 'INVALID_INPUT' };
    }
  }

  const captionErr = validatePlatformOptionsForPost(caption, platforms, normalizedOptions as any);
  if (captionErr) {
    return { ok: false, status: 400, error: captionErr, code: 'INVALID_INPUT' };
  }

  const uniqueMediaIds = [...new Set(mediaAssetIds ?? [])];
  const existingMediaSet = new Set(existingMediaIds ?? []);
  const resolvedAssets: Array<{ id: string; contentType: string; objectKey: string; sizeBytes: number }> = [];

  if (uniqueMediaIds.length > 0) {
    for (const assetId of uniqueMediaIds) {
      const { data: assetRaw, error: assetError } = await db
        .from('media_assets')
        .select('id, user_id, object_key, content_type, size_bytes, status, attached_post_id')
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
      if (!asset) {
        return { ok: false, status: 400, error: MESSAGES_ID.MEDIA_OWNERSHIP_INVALID, code: 'INVALID_INPUT' };
      }
      const status = (asset as any).status as string;
      // Reuse is allowed: attached media may be referenced by multiple posts in the same workspace.
      // Only pending/attached assets are usable; deleting/deleted are not.
      if (status !== 'pending' && status !== 'attached') {
        return { ok: false, status: 409, error: MESSAGES_ID.MEDIA_ALREADY_ATTACHED, code: 'INVALID_INPUT' };
      }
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
      const meta = mediaMetadataList?.[idx] ?? (idx === 0 ? mediaMetadata : undefined);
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
      let head: Awaited<ReturnType<typeof headTigrisObject>> | boolean;
      try {
        head = await headTigrisObject(
          {
            accessKeyId: env.TIGRIS_ACCESS_KEY_ID,
            secretAccessKey: env.TIGRIS_SECRET_ACCESS_KEY,
            bucket: env.TIGRIS_BUCKET,
            endpoint: env.TIGRIS_ENDPOINT,
            region: env.TIGRIS_REGION,
            objectKey: asset.objectKey,
          },
          { withMetadata: true }
        );
      } catch (error) {
        console.error('post-creation Tigris media check failed:', {
          endpoint: env.TIGRIS_ENDPOINT,
          region: env.TIGRIS_REGION,
          bucket: env.TIGRIS_BUCKET,
          objectKey: asset.objectKey,
          error: error instanceof Error ? error.message : String(error),
        });
        head = null as any;
      }
      if (head === null || head === undefined) return { ok: false, status: 500, error: MESSAGES_ID.INTERNAL_ERROR };
      const exists = typeof head === 'boolean' ? head : head.exists;
      if (!exists) {
        return { ok: false, status: 400, error: MESSAGES_ID.MEDIA_UPLOAD_INCOMPLETE, code: 'INVALID_INPUT' };
      }

      // D10: trust the stored object's real size, not the client-declared size.
      const actualSize = typeof head === 'boolean' ? null : head.contentLength;
      if (actualSize !== null && actualSize !== asset.sizeBytes) {
        const { error: sizeError } = await (adminDb ?? db)
          .from('media_assets')
          .update({ size_bytes: actualSize, updated_at: new Date().toISOString() })
          .eq('id', asset.id)
          .eq('workspace_id', workspaceId);
        if (sizeError) {
          const code = String((sizeError as any)?.code ?? '');
          if (code === 'PT429') {
            return { ok: false, status: 429, error: MESSAGES_ID.QUOTA_STORAGE_EXCEEDED, code: 'QUOTA_EXCEEDED' };
          }
          return { ok: false, status: 500, error: MESSAGES_ID.INTERNAL_ERROR };
        }
        asset.sizeBytes = actualSize;
      }
    }
  } else {
    const mediaErr = mediaRequirementError(platforms, null);
    if (mediaErr) return { ok: false, status: 400, error: mediaErr, code: 'INVALID_INPUT' };
  }

  const modeMediaErr = validatePublishingModeMedia(
    platforms,
    rawOptions as any,
    resolvedAssets.map((a) => a.contentType)
  );
  if (modeMediaErr) return { ok: false, status: 400, error: modeMediaErr, code: 'INVALID_INPUT' };

  if (platforms.includes('tiktok')) {
    const ttOpts = ((normalizedOptions as any)?.tiktok ?? {}) as {
      privacyLevel?: string;
      disableComment?: boolean;
      disableDuet?: boolean;
      disableStitch?: boolean;
    };
    const tokenKey = env.TOKEN_ENCRYPTION_KEY;
    if (!tokenKey) return { ok: false, status: 500, error: MESSAGES_ID.INTERNAL_ERROR };
    const tiktokAccounts = (accounts as any[]).filter((a) => a.platform === 'tiktok');
    for (const account of tiktokAccounts) {
      if (!account.encrypted_access_token) {
        return { ok: false, status: 400, error: MESSAGES_ID.OAUTH_FAILED, code: 'INVALID_INPUT' };
      }
      let creator;
      try {
        const token = await decryptToken(account.encrypted_access_token, tokenKey);
        creator = await fetchTikTokCreatorInfo(token);
      } catch {
        // Fail closed: creator capability query is required at this trust boundary.
        return {
          ok: false,
          status: 502,
          error: MESSAGES_ID.OAUTH_FAILED,
          code: 'TIKTOK_CREATOR_INFO_UNAVAILABLE',
        };
      }
      const constraintErr = validateTikTokCreatorConstraints(
        ttOpts,
        creator,
        mediaMetadata?.durationSeconds ?? mediaMetadataList?.[0]?.durationSeconds
      );
      if (constraintErr) return { ok: false, status: 400, error: constraintErr, code: 'INVALID_INPUT' };
    }
  }

  for (const platform of platforms) {
    if (!isPlatformAvailable(platform)) {
      return { ok: false, status: 409, error: MESSAGES_ID.PLATFORM_UNAVAILABLE, code: 'PLATFORM_UNAVAILABLE' };
    }
  }

  return {
    ok: true,
    accounts: accounts as any[],
    platforms,
    uniqueMediaIds,
  };
}

export async function applyPublishingConsentToPostTargets(params: {
  db: DbClient;
  workspaceId: string;
  postId: string;
  caption: string;
  scheduledAt: string | null;
  mediaAssetIds: string[];
  targets: Array<{ id: string; platform: Platform; social_account_id: string; platform_options?: unknown }>;
  consent: unknown;
  consentTrusted: boolean;
  consentUserId?: string | null;
  env: TigrisEnv;
}): Promise<{ ok: true; updated: number; rollback: () => Promise<void> } | { ok: false; status: number; error: string; code?: string }> {
  const requiredTargets = params.targets.filter((t) => platformsRequiringPublishingConsent([t.platform]).length > 0);
  if (requiredTargets.length === 0) return { ok: true, updated: 0, rollback: async () => {} };

  if (!params.consentTrusted) {
    return {
      ok: false,
      status: 409,
      error: 'Persetujuan publikasi platform wajib dikonfirmasi oleh pengguna di dashboard sebelum menjadwalkan/mempublikasikan konten ini.',
      code: 'PUBLISHING_CONSENT_REQUIRED',
    };
  }

  const consentCheck = validatePublishingConsentPayload({
    platforms: requiredTargets.map((t) => t.platform),
    consent: params.consent,
  });
  if (!consentCheck.ok) {
    return { ok: false, status: 400, error: consentCheck.error, code: 'PUBLISHING_CONSENT_INVALID' };
  }

  const uniqueMediaIds = [...new Set(params.mediaAssetIds)];
  const { data: consentAssets, error: consentAssetsError } = await params.db
    .from('media_assets')
    .select('id, object_key')
    .eq('workspace_id', params.workspaceId)
    .in('id', uniqueMediaIds);
  if (consentAssetsError) return { ok: false, status: 500, error: MESSAGES_ID.INTERNAL_ERROR };

  let mediaVersions: string[];
  try {
    const versions = await readConsentMediaVersions({
      assets: (consentAssets ?? []) as Array<{ id: string; object_key: string }>,
      mediaAssetIds: uniqueMediaIds,
      storage: params.env,
    });
    if (!versions) {
      return {
        ok: false,
        status: 409,
        error: 'Identitas media tidak dapat diverifikasi. Unggah ulang media sebelum mengizinkan publikasi.',
        code: 'PUBLISHING_CONSENT_INVALID',
      };
    }
    mediaVersions = versions;
  } catch {
    return {
      ok: false,
      status: 503,
      error: 'Identitas media tidak dapat diverifikasi saat ini.',
      code: 'PUBLISHING_CONSENT_INVALID',
    };
  }

  const targetIds = requiredTargets.map((t) => t.id);
  const { data: existingRows, error: existingRowsError } = await params.db
    .from('post_targets')
    .select('id, consent_fingerprint, consent_accepted_at, consent_notice_version, consent_user_id, consent_payload')
    .eq('post_id', params.postId)
    .eq('workspace_id', params.workspaceId)
    .in('id', targetIds);
  if (existingRowsError) return { ok: false, status: 500, error: MESSAGES_ID.INTERNAL_ERROR };
  const previousById = new Map(((existingRows ?? []) as any[]).map((r) => [r.id, r]));

  const acceptedAt = new Date().toISOString();
  const updatedIds: string[] = [];
  for (const target of requiredTargets) {
    const consent = consentCheck.normalized[target.platform];
    const fingerprint = await computePublishingConsentFingerprint({
      workspaceId: params.workspaceId,
      platform: target.platform,
      socialAccountId: target.social_account_id,
      caption: params.caption,
      mediaAssetIds: uniqueMediaIds,
      mediaVersions,
      platformOptions: (target.platform_options && typeof target.platform_options === 'object') ? target.platform_options : {},
      scheduledAt: params.scheduledAt,
    });
    const { error: updateError } = await params.db
      .from('post_targets')
      .update({
        consent_fingerprint: fingerprint,
        consent_accepted_at: acceptedAt,
        consent_notice_version: consent?.noticeVersion ?? null,
        consent_user_id: consent ? (params.consentUserId ?? null) : null,
        consent_payload: consent ?? {},
        updated_at: acceptedAt,
      })
      .eq('id', target.id)
      .eq('post_id', params.postId)
      .eq('workspace_id', params.workspaceId);
    if (updateError) {
      for (const updatedId of updatedIds) {
        const prev = previousById.get(updatedId);
        if (!prev) continue;
        await params.db
          .from('post_targets')
          .update({
            consent_fingerprint: prev.consent_fingerprint ?? null,
            consent_accepted_at: prev.consent_accepted_at ?? null,
            consent_notice_version: prev.consent_notice_version ?? null,
            consent_user_id: prev.consent_user_id ?? null,
            consent_payload: prev.consent_payload ?? {},
            updated_at: new Date().toISOString(),
          })
          .eq('id', updatedId)
          .eq('post_id', params.postId)
          .eq('workspace_id', params.workspaceId);
      }
      return { ok: false, status: 500, error: MESSAGES_ID.INTERNAL_ERROR };
    }
    updatedIds.push(target.id);
  }

  const rollback = async () => {
    for (const updatedId of updatedIds) {
      const prev = previousById.get(updatedId);
      if (!prev) continue;
      await params.db
        .from('post_targets')
        .update({
          consent_fingerprint: prev.consent_fingerprint ?? null,
          consent_accepted_at: prev.consent_accepted_at ?? null,
          consent_notice_version: prev.consent_notice_version ?? null,
          consent_user_id: prev.consent_user_id ?? null,
          consent_payload: prev.consent_payload ?? {},
          updated_at: new Date().toISOString(),
        })
        .eq('id', updatedId)
        .eq('post_id', params.postId)
        .eq('workspace_id', params.workspaceId);
    }
  };

  return { ok: true, updated: requiredTargets.length, rollback };
}

export async function createDraftPost(params: {
  db: DbClient;
  adminDb?: DbClient;
  env?: TigrisEnv;
  workspaceId: string;
  userId: string;
  input: CreateDraftPostInput;
}): Promise<CreateDraftPostResult> {
  const { db, workspaceId, userId, input } = params;
  const adminDb = params.adminDb ?? db;

  const parsed = CreateDraftSchema.safeParse({
    caption: input.caption,
    scheduledAt: input.scheduledAt,
    targetAccountIds: input.targetAccountIds,
    mediaAssetIds: input.mediaAssetIds,
    platformOptions: input.platformOptions,
    mediaMetadata: input.mediaMetadata,
    mediaMetadataList: input.mediaMetadataList,
  });
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      error: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT,
      code: 'INVALID_INPUT',
    };
  }

  const {
    caption,
    scheduledAt,
    targetAccountIds,
    mediaAssetIds,
    platformOptions,
  } = parsed.data;

  const uniqueTargetIds = [...new Set(targetAccountIds)];
  let accounts: any[] = [];
  if (uniqueTargetIds.length > 0) {
    const { data: accRows, error: accError } = await db
      .from('social_accounts')
      .select('id, platform, status')
      .eq('workspace_id', workspaceId)
      .in('id', uniqueTargetIds);

    if (accError) return { ok: false, status: 500, error: MESSAGES_ID.INTERNAL_ERROR };
    if (!accRows || accRows.length !== uniqueTargetIds.length) {
      return { ok: false, status: 400, error: MESSAGES_ID.INVALID_INPUT, code: 'INVALID_INPUT' };
    }
    for (const a of accRows as any[]) {
      if (a.status === 'revoked' || a.status === 'pending') {
        return { ok: false, status: 400, error: MESSAGES_ID.INVALID_INPUT, code: 'INVALID_INPUT' };
      }
    }
    accounts = accRows as any[];
  }

  const uniqueMediaIds = [...new Set(mediaAssetIds ?? [])];
  if (uniqueMediaIds.length > 0) {
    const mediaCheck = await validatePendingMediaAssets({
      db,
      workspaceId,
      assetIds: uniqueMediaIds,
    });
    if (!mediaCheck.ok) return mediaCheck;
  }

  const { data: post, error: postError } = await db
    .from('posts')
    .insert({
      user_id: userId,
      workspace_id: workspaceId,
      caption,
      media_asset_ids: uniqueMediaIds,
      scheduled_at: scheduledAt ?? null,
      status: 'draft',
      platform_options: platformOptions ?? {},
    })
    .select(POST_RETURNING_FIELDS)
    .single();

  if (postError || !post) {
    console.error('post-creation draft insert failed:', {
      code: (postError as any)?.code,
      message: (postError as any)?.message,
      hasMedia: uniqueMediaIds.length > 0,
    });
    return { ok: false, status: 500, error: MESSAGES_ID.INTERNAL_ERROR };
  }

  let attachedIds: string[] = [];
  if (uniqueMediaIds.length > 0) {
    const attachRes = await attachMediaAssets({
      adminDb,
      workspaceId,
      postId: (post as any).id,
      assetIds: uniqueMediaIds,
    });
    if (!attachRes.ok) {
      await db.from('posts').delete().eq('id', (post as any).id).eq('workspace_id', workspaceId);
      return { ok: false, status: 409, error: MESSAGES_ID.MEDIA_ALREADY_ATTACHED, code: 'INVALID_INPUT' };
    }
    attachedIds = attachRes.attachedIds;
  }

  let targets: any[] = [];
  if (accounts.length > 0) {
    const targetInserts = accounts.map((acc) => ({
      post_id: (post as any).id,
      user_id: userId,
      workspace_id: workspaceId,
      social_account_id: acc.id,
      platform: acc.platform,
      status: 'pending' as const,
      platform_options: (platformOptions as any)?.[acc.platform] ?? {},
    }));

    const { data: insertedTargets, error: targetsError } = await db
      .from('post_targets')
      .insert(targetInserts)
      .select('id, post_id, social_account_id, platform, status, platform_options, created_at');

    if (targetsError) {
      console.error('post-creation draft target insert failed:', {
        code: (targetsError as any).code,
        message: (targetsError as any).message,
        postId: (post as any).id,
      });
      await rollbackAttachedMediaAssets({ adminDb, workspaceId, assetIds: attachedIds, excludePostId: (post as any).id });
      await db.from('posts').delete().eq('id', (post as any).id).eq('workspace_id', workspaceId);
      return { ok: false, status: 500, error: MESSAGES_ID.INTERNAL_ERROR };
    }
    targets = insertedTargets ?? [];
  }

  return { ok: true, post, targets };
}

export async function createScheduledPost(params: {
  db: DbClient;
  adminDb: DbClient;
  env: TigrisEnv;
  workspaceId: string;
  userId: string;
  planId?: PlanId;
  timezone?: string | null;
  input: CreateScheduledPostInput;
}): Promise<CreateScheduledPostResult> {
  const { db, adminDb, env, workspaceId, userId, input } = params;
  if (isPublishingDisabledInStaging(env)) {
    return { ok: false, status: 409, error: STAGING_PUBLISHING_DISABLED_MESSAGE, code: 'INVALID_STATE' };
  }
  const parsed = CreatePostSchema.safeParse({
    caption: input.caption,
    scheduledAt: input.scheduledAt,
    targetAccountIds: input.targetAccountIds,
    mediaAssetIds: input.mediaAssetIds ?? [],
    platformOptions: input.platformOptions,
    publishNow: input.publishNow ?? false,
    mediaMetadata: input.mediaMetadata,
    mediaMetadataList: input.mediaMetadataList,
  });
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      error: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT,
      code: 'INVALID_INPUT',
    };
  }

  const {
    caption,
    scheduledAt,
    targetAccountIds,
    mediaAssetIds,
    platformOptions,
  } = parsed.data;

  const validated = await validatePublishablePost({
    db,
    adminDb,
    env,
    workspaceId,
    caption,
    targetAccountIds,
    mediaAssetIds,
    platformOptions,
    mediaMetadata: parsed.data.mediaMetadata,
    mediaMetadataList: parsed.data.mediaMetadataList,
  });
  if (!validated.ok) return validated;

  const { accounts, uniqueMediaIds } = validated;

  const requiredConsentPlatforms = platformsRequiringPublishingConsent(validated.platforms);
  let consentMap: PublishingConsentMap = {};
  if (requiredConsentPlatforms.length > 0) {
    // Only trusted interactive dashboard/user-session flows may record mandatory platform consent.
    if (!input.publishingConsentTrusted) {
      return {
        ok: false,
        status: 409,
        error: 'Persetujuan publikasi platform wajib dikonfirmasi oleh pengguna di dashboard sebelum menjadwalkan/mempublikasikan konten ini.',
        code: 'PUBLISHING_CONSENT_REQUIRED',
      };
    }
    const consentCheck = validatePublishingConsentPayload({ platforms: validated.platforms, consent: input.publishingConsent });
    if (!consentCheck.ok) return { ok: false, status: 400, error: consentCheck.error, code: 'PUBLISHING_CONSENT_INVALID' };
    consentMap = consentCheck.normalized;
  }

  let consentMediaVersions: string[] = [];
  if (requiredConsentPlatforms.length > 0) {
    const { data: consentAssets, error: consentAssetsError } = await adminDb
      .from('media_assets')
      .select('id, object_key')
      .eq('workspace_id', workspaceId)
      .in('id', uniqueMediaIds);
    if (consentAssetsError) return { ok: false, status: 500, error: MESSAGES_ID.INTERNAL_ERROR };
    try {
      const versions = await readConsentMediaVersions({ assets: consentAssets ?? [], mediaAssetIds: uniqueMediaIds, storage: env });
      if (!versions) return { ok: false, status: 409, error: 'Identitas media tidak dapat diverifikasi. Unggah ulang media sebelum mengizinkan publikasi.', code: 'PUBLISHING_CONSENT_INVALID' };
      consentMediaVersions = versions;
    } catch {
      return { ok: false, status: 503, error: 'Identitas media tidak dapat diverifikasi saat ini.', code: 'PUBLISHING_CONSENT_INVALID' };
    }
  }

  const { planId, timezone, billingAccountId, quotaTimezone } = await resolveWorkspacePlanAndTimezone(adminDb, workspaceId, {
    planId: params.planId,
    timezone: params.timezone,
  });
  const plan = getPlanDefinition(planId);
  const publicationCount = accounts.length;

  const postId = crypto.randomUUID();
  const usageDate = resolveWorkspaceUsageDate(
    parsed.data.publishNow ? null : scheduledAt,
    quotaTimezone ?? timezone
  );

  const quotaReservation = await reservePublicationQuotaSlots(adminDb, {
    workspaceId,
    planId,
    publicationCount,
    billingAccountId,
    reservationKeyPrefix: `post:${postId}`,
    timezone: quotaTimezone ?? timezone,
  });
  if (!quotaReservation.ok) {
    return {
      ok: false,
      status: quotaReservation.status,
      error: quotaReservation.message,
      code: quotaReservation.status === 429 ? 'QUOTA_EXCEEDED' : undefined,
    };
  }

  const reserveRes = await reserveDailyPostSlot(adminDb, {
    workspaceId,
    planId,
    usageDate,
    amount: publicationCount,
    billingAccountId,
  });
  if (!reserveRes.ok) {
    await releasePublicationQuotaSlots(adminDb, quotaReservation.reserved);
    return {
      ok: false,
      status: reserveRes.status,
      error: reserveRes.message,
      code: reserveRes.status === 429 ? 'QUOTA_EXCEEDED' : undefined,
    };
  }

  const { data: post, error: postError } = await db
    .from('posts')
    .insert({
      id: postId,
      user_id: userId,
      workspace_id: workspaceId,
      caption,
      media_asset_ids: uniqueMediaIds,
      scheduled_at: scheduledAt,
      daily_quota_usage_date: (getPlanDefinition(planId).maxPublicationsPerDay ?? getPlanDefinition(planId).maxPostsPerDay) !== null ? usageDate : null,
      status: 'scheduled',
      platform_options: platformOptions ?? {},
    })
    .select(POST_RETURNING_FIELDS)
    .single();

  if (postError || !post) {
    if ((plan.maxPublicationsPerDay ?? plan.maxPostsPerDay) !== null) {
      await releaseDailyPostSlot(adminDb, { workspaceId, usageDate, amount: publicationCount, billingAccountId });
    }
    await releasePublicationQuotaSlots(adminDb, quotaReservation.reserved);
    console.error('post-creation insert failed:', {
      code: (postError as any)?.code,
      message: (postError as any)?.message,
      hasMedia: uniqueMediaIds.length > 0,
    });
    return { ok: false, status: 500, error: MESSAGES_ID.INTERNAL_ERROR };
  }

  let attachedIds: string[] = [];
  if (uniqueMediaIds.length > 0) {
    const attachRes = await attachMediaAssets({
      adminDb,
      workspaceId,
      postId: (post as any).id,
      assetIds: uniqueMediaIds,
    });
    if (!attachRes.ok) {
      await db.from('posts').delete().eq('id', (post as any).id).eq('workspace_id', workspaceId);
      if ((plan.maxPublicationsPerDay ?? plan.maxPostsPerDay) !== null) {
        await releaseDailyPostSlot(adminDb, { workspaceId, usageDate, amount: publicationCount, billingAccountId });
      }
      await releasePublicationQuotaSlots(adminDb, quotaReservation.reserved);
      return { ok: false, status: 409, error: MESSAGES_ID.MEDIA_ALREADY_ATTACHED, code: 'INVALID_INPUT' };
    }
    attachedIds = attachRes.attachedIds;
  }

  const targetInserts = await Promise.all(accounts.map(async (acc) => {
    const consent = consentMap[acc.platform as keyof PublishingConsentMap];
    const fingerprint = consent ? await computePublishingConsentFingerprint({
      workspaceId,
      platform: acc.platform,
      socialAccountId: acc.id,
      caption,
      mediaAssetIds: uniqueMediaIds,
      mediaVersions: consentMediaVersions,
      platformOptions: (platformOptions as any)?.[acc.platform] ?? {},
      scheduledAt,
    }) : null;
    return {
      post_id: (post as any).id,
      user_id: userId,
      workspace_id: workspaceId,
      social_account_id: acc.id,
      platform: acc.platform,
      status: 'pending' as const,
      platform_options: (platformOptions as any)?.[acc.platform] ?? {},
      consent_fingerprint: fingerprint,
      consent_accepted_at: consent ? new Date().toISOString() : null,
      consent_notice_version: consent?.noticeVersion ?? null,
      consent_user_id: consent ? (input.publishingConsentUserId ?? null) : null,
      consent_payload: consent ?? {},
    };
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
    await rollbackAttachedMediaAssets({ adminDb, workspaceId, assetIds: attachedIds, excludePostId: (post as any).id });
    await db.from('posts').delete().eq('id', (post as any).id).eq('workspace_id', workspaceId);
    if ((plan.maxPublicationsPerDay ?? plan.maxPostsPerDay) !== null) {
      await releaseDailyPostSlot(adminDb, { workspaceId, usageDate, amount: publicationCount, billingAccountId });
    }
    await releasePublicationQuotaSlots(adminDb, quotaReservation.reserved);
    return { ok: false, status: 500, error: MESSAGES_ID.INTERNAL_ERROR };
  }

  return { ok: true, post, targets: targets ?? [] };
}
