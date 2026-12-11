import { z } from 'zod';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  ALLOWED_MEDIA_MIME_TYPES,
  ALLOWED_VIDEO_MIME_TYPES,
  FREE_TIER_QUOTAS,
  MAX_CAROUSEL_ITEMS,
  MESSAGES_ID,
  type Phase1Platform,
} from './constants';
import {
  PLATFORM_RULES,
  resolvePlatformCaption,
  validatePlatformCaption,
  type MediaMetadata,
} from './platform-rules';

const imageMimeSet = new Set<string>(ALLOWED_IMAGE_MIME_TYPES);
const videoMimeSet = new Set<string>(ALLOWED_VIDEO_MIME_TYPES);
const allMediaMimeSet = new Set<string>(ALLOWED_MEDIA_MIME_TYPES);

/** Caption limits are shared so the composer counter and the API agree. */
export const CAPTION_MAX_LENGTH = 2200;
export const CAPTION_TOO_LONG_MESSAGE = `Caption maksimal ${CAPTION_MAX_LENGTH} karakter.`;

/**
 * Caption rule used by both the composer (inline feedback) and the API
 * (`CreatePostSchema`). Returns the first problem, or null when valid.
 */
export function validateCaption(caption: string): string | null {
  const trimmed = caption.trim();
  if (trimmed.length === 0) return MESSAGES_ID.CAPTION_REQUIRED;
  if (trimmed.length > CAPTION_MAX_LENGTH) return CAPTION_TOO_LONG_MESSAGE;
  return null;
}

export interface SelectedMedia {
  contentType: string;
  sizeBytes: number;
}

/** File-level rule (type/size) shared by client precheck and server presign. */
export function validateMediaFile(media: SelectedMedia): string | null {
  if (!allMediaMimeSet.has(media.contentType)) return MESSAGES_ID.UNSUPPORTED_MIME_TYPE;
  if (!Number.isFinite(media.sizeBytes) || media.sizeBytes <= 0) return MESSAGES_ID.INVALID_INPUT;
  if (imageMimeSet.has(media.contentType) && media.sizeBytes > FREE_TIER_QUOTAS.maxImageBytes) {
    return MESSAGES_ID.FILE_TOO_LARGE_IMAGE;
  }
  if (videoMimeSet.has(media.contentType) && media.sizeBytes > FREE_TIER_QUOTAS.maxVideoBytes) {
    return MESSAGES_ID.FILE_TOO_LARGE_VIDEO;
  }
  return null;
}

export const PresignUploadSchema = z
  .object({
    filename: z.string().trim().min(1, MESSAGES_ID.INVALID_INPUT).max(255),
    contentType: z.enum(ALLOWED_MEDIA_MIME_TYPES, {
      errorMap: () => ({ message: MESSAGES_ID.UNSUPPORTED_MIME_TYPE }),
    }),
    sizeBytes: z.number().int().positive(MESSAGES_ID.INVALID_INPUT),
  })
  .superRefine((data, ctx) => {
    if (imageMimeSet.has(data.contentType) && data.sizeBytes > FREE_TIER_QUOTAS.maxImageBytes) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['sizeBytes'],
        message: MESSAGES_ID.FILE_TOO_LARGE_IMAGE,
      });
    }
    if (videoMimeSet.has(data.contentType) && data.sizeBytes > FREE_TIER_QUOTAS.maxVideoBytes) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['sizeBytes'],
        message: MESSAGES_ID.FILE_TOO_LARGE_VIDEO,
      });
    }
  });

export type PresignUploadInput = z.infer<typeof PresignUploadSchema>;

const CaptionOverrideSchema = (max: number, message: string) =>
  z.string({ invalid_type_error: MESSAGES_ID.INVALID_INPUT }).trim().max(max, message).optional();

const AltTextLongSchema = z
  .string({ invalid_type_error: MESSAGES_ID.INVALID_INPUT })
  .trim()
  .max(1000, MESSAGES_ID.ALT_TEXT_TOO_LONG)
  .optional();

const AltTextShortSchema = z
  .string({ invalid_type_error: MESSAGES_ID.INVALID_INPUT })
  .trim()
  .max(500, MESSAGES_ID.PINTEREST_ALT_TEXT_TOO_LONG)
  .optional();

export const YouTubeOptionsSchema = z.object({
  title: z
    .string({
      required_error: MESSAGES_ID.YOUTUBE_TITLE_INVALID,
      invalid_type_error: MESSAGES_ID.INVALID_INPUT,
    })
    .trim()
    .min(1, MESSAGES_ID.YOUTUBE_TITLE_INVALID)
    .max(100, MESSAGES_ID.YOUTUBE_TITLE_INVALID),
  description: z
    .string({ invalid_type_error: MESSAGES_ID.INVALID_INPUT })
    .max(5000, MESSAGES_ID.YOUTUBE_DESCRIPTION_TOO_LONG)
    .optional(),
  privacyStatus: z
    .enum(['public', 'unlisted', 'private'], {
      errorMap: () => ({ message: MESSAGES_ID.YOUTUBE_PRIVACY_INVALID }),
    })
    .default('private'),
  selfDeclaredMadeForKids: z
    .boolean({ invalid_type_error: MESSAGES_ID.INVALID_INPUT })
    .default(false),
  tags: z
    .array(z.string({ invalid_type_error: MESSAGES_ID.INVALID_INPUT }).trim().min(1).max(100), {
      invalid_type_error: MESSAGES_ID.INVALID_INPUT,
    })
    .optional()
    .superRefine((tags, ctx) => {
      if (!tags) return;
      const total = tags.join(',').length;
      if (total > 500) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: MESSAGES_ID.YOUTUBE_TAGS_TOO_LONG,
        });
      }
    }),
  captionOverride: CaptionOverrideSchema(PLATFORM_RULES.youtube.captionMaxLength, MESSAGES_ID.YOUTUBE_DESCRIPTION_TOO_LONG),
});

export const TikTokOptionsSchema = z
  .object({
    privacyLevel: z.enum(
      ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'],
      { errorMap: () => ({ message: MESSAGES_ID.TIKTOK_PRIVACY_REQUIRED }) }
    ),
    disableComment: z.boolean({ invalid_type_error: MESSAGES_ID.INVALID_INPUT }).default(false),
    disableDuet: z.boolean({ invalid_type_error: MESSAGES_ID.INVALID_INPUT }).default(false),
    disableStitch: z.boolean({ invalid_type_error: MESSAGES_ID.INVALID_INPUT }).default(false),
    commercialContent: z
      .enum(['none', 'your_brand', 'branded_content', 'both'], {
        errorMap: () => ({ message: MESSAGES_ID.INVALID_INPUT }),
      })
      .optional(),
    musicConsent: z.literal(true, {
      errorMap: () => ({ message: MESSAGES_ID.TIKTOK_MUSIC_CONSENT_REQUIRED }),
    }),
    captionOverride: CaptionOverrideSchema(PLATFORM_RULES.tiktok.captionMaxLength, MESSAGES_ID.TIKTOK_CAPTION_TOO_LONG),
  })
  .superRefine((data, ctx) => {
    const branded = data.commercialContent === 'branded_content' || data.commercialContent === 'both';
    if (branded && data.privacyLevel === 'SELF_ONLY') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['privacyLevel'],
        message: MESSAGES_ID.TIKTOK_BRANDED_SELF_ONLY_CONFLICT,
      });
    }
  });

export const ThreadsOptionsSchema = z
  .object({
    replyControl: z
      .enum(['everyone', 'accounts_you_follow', 'mentioned_only'], {
        errorMap: () => ({ message: MESSAGES_ID.INVALID_INPUT }),
      })
      .optional(),
    altText: AltTextLongSchema,
    topicTag: z
      .string({ invalid_type_error: MESSAGES_ID.INVALID_INPUT })
      .trim()
      .min(1, MESSAGES_ID.THREADS_TOPIC_TAG_INVALID)
      .max(50, MESSAGES_ID.THREADS_TOPIC_TAG_INVALID)
      .refine((v) => !v.includes('.') && !v.includes('&'), MESSAGES_ID.THREADS_TOPIC_TAG_INVALID)
      .optional(),
    captionOverride: CaptionOverrideSchema(PLATFORM_RULES.threads.captionMaxLength, MESSAGES_ID.THREADS_CAPTION_TOO_LONG),
  })
  .strict(MESSAGES_ID.INVALID_INPUT);

export const PinterestOptionsSchema = z.object({
  boardId: z
    .string({
      required_error: MESSAGES_ID.PINTEREST_BOARD_REQUIRED,
      invalid_type_error: MESSAGES_ID.INVALID_INPUT,
    })
    .trim()
    .min(1, MESSAGES_ID.PINTEREST_BOARD_REQUIRED),
  link: z
    .string({
      required_error: MESSAGES_ID.PINTEREST_LINK_REQUIRED,
      invalid_type_error: MESSAGES_ID.INVALID_INPUT,
    })
    .trim()
    .url(MESSAGES_ID.PINTEREST_LINK_INVALID)
    .refine((v) => v.toLowerCase().startsWith('https://'), MESSAGES_ID.PINTEREST_LINK_INVALID),
  title: z.string({ invalid_type_error: MESSAGES_ID.INVALID_INPUT }).trim().max(100).optional(),
  altText: AltTextShortSchema,
  captionOverride: CaptionOverrideSchema(PLATFORM_RULES.pinterest.captionMaxLength, MESSAGES_ID.PINTEREST_DESCRIPTION_TOO_LONG),
});

export const InstagramOptionsSchema = z
  .object({
    /** Explicit publishing intent: feed post, Reel, or Story (D3/D4). */
    mode: z.enum(['feed', 'reel', 'story']).default('feed'),
    altText: AltTextLongSchema,
    captionOverride: CaptionOverrideSchema(PLATFORM_RULES.instagram.captionMaxLength, CAPTION_TOO_LONG_MESSAGE),
  })
  .strict(MESSAGES_ID.INVALID_INPUT);

export const FacebookOptionsSchema = z
  .object({
    /** Explicit publishing intent: standard post, Reel, or Story (D5). */
    mode: z.enum(['post', 'reel', 'story']).default('post'),
    captionOverride: CaptionOverrideSchema(PLATFORM_RULES.facebook.captionMaxLength, `Caption Facebook maksimal ${PLATFORM_RULES.facebook.captionMaxLength} karakter.`),
  })
  .strict(MESSAGES_ID.INVALID_INPUT);

export const PlatformOptionsSchema = z
  .object({
    youtube: YouTubeOptionsSchema.optional(),
    tiktok: TikTokOptionsSchema.optional(),
    instagram: InstagramOptionsSchema.optional(),
    facebook: FacebookOptionsSchema.optional(),
    threads: ThreadsOptionsSchema.optional(),
    pinterest: PinterestOptionsSchema.optional(),
  })
  .strict(MESSAGES_ID.INVALID_INPUT);

export type YouTubeOptions = z.infer<typeof YouTubeOptionsSchema>;
export type TikTokOptions = z.infer<typeof TikTokOptionsSchema>;
export type ThreadsOptions = z.infer<typeof ThreadsOptionsSchema>;
export type PinterestOptions = z.infer<typeof PinterestOptionsSchema>;
export type InstagramOptions = z.infer<typeof InstagramOptionsSchema>;
export type FacebookOptions = z.infer<typeof FacebookOptionsSchema>;
export type PlatformOptions = z.infer<typeof PlatformOptionsSchema>;

export const MediaMetadataSchema = z
  .object({
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
    durationSeconds: z.number().positive().optional(),
  })
  .strict(MESSAGES_ID.INVALID_INPUT);

export type MediaMetadataInput = z.infer<typeof MediaMetadataSchema>;

/**
 * Platform/media compatibility rule. Uses stored MIME types (server) or the
 * selected file type (client) so both sides enforce the same matrix.
 *
 * Matrix (current, honest to publisher capabilities):
 * - Facebook: text/image/video allowed.
 * - Instagram: image/video required.
 * - TikTok: video required (images rejected).
 * - YouTube: video required. Image posts are NOT supported by the current
 *   YouTube videos.insert publisher path; we reject deterministically.
 */
export const UploadFromUrlSchema = z.object({
  url: z
    .string({ invalid_type_error: MESSAGES_ID.INVALID_MEDIA_URL })
    .trim()
    .url(MESSAGES_ID.INVALID_MEDIA_URL)
    .max(2048, MESSAGES_ID.INVALID_MEDIA_URL)
    .refine((u) => u.startsWith('https://'), MESSAGES_ID.INVALID_MEDIA_URL),
});

export type UploadFromUrlInput = z.infer<typeof UploadFromUrlSchema>;

function singleMediaRequirementError(
  platforms: readonly Phase1Platform[],
  contentType: string | null
): string | null {
  const needsMedia = platforms.some((p) =>
    p === 'youtube' || p === 'tiktok' || p === 'instagram' || p === 'pinterest'
  );
  const isVideo = contentType !== null && videoMimeSet.has(contentType);
  const isImage = contentType !== null && imageMimeSet.has(contentType);

  if (needsMedia && contentType === null) {
    if (platforms.includes('youtube')) return MESSAGES_ID.YOUTUBE_VIDEO_REQUIRED;
    if (platforms.includes('tiktok')) return MESSAGES_ID.TIKTOK_VIDEO_REQUIRED;
    if (platforms.includes('pinterest')) return MESSAGES_ID.PINTEREST_MEDIA_REQUIRED;
    return MESSAGES_ID.INSTAGRAM_MEDIA_REQUIRED;
  }

  // YouTube has no supported image-post path in this product (videos.insert only).
  if (platforms.includes('youtube') && isImage) {
    return MESSAGES_ID.YOUTUBE_IMAGE_NOT_SUPPORTED;
  }
  // TikTok only accepts video.
  if (platforms.includes('tiktok') && !isVideo) {
    return MESSAGES_ID.TIKTOK_VIDEO_REQUIRED;
  }
  // YouTube requires a video (covers non-image, non-video content types).
  if (platforms.includes('youtube') && !isVideo) {
    return MESSAGES_ID.YOUTUBE_VIDEO_REQUIRED;
  }
  // Instagram requires image or video.
  if (platforms.includes('instagram') && !isVideo && !isImage) {
    return MESSAGES_ID.MEDIA_TYPE_MISMATCH;
  }
  // Pinterest requires supported image or video.
  if (platforms.includes('pinterest') && !isVideo && !isImage) {
    return MESSAGES_ID.PINTEREST_IMAGE_NOT_SUPPORTED;
  }
  // Threads accepts text/image/video; if media is present it must be supported.
  if (platforms.includes('threads') && contentType !== null && !isVideo && !isImage) {
    return MESSAGES_ID.THREADS_IMAGE_NOT_SUPPORTED;
  }
  return null;
}

export function mediaRequirementError(
  platforms: readonly Phase1Platform[],
  contentTypeOrList: string | readonly string[] | null
): string | null {
  const list = Array.isArray(contentTypeOrList)
    ? contentTypeOrList
    : contentTypeOrList === null
      ? []
      : [contentTypeOrList];

  if (list.length === 0) return singleMediaRequirementError(platforms, null);
  if (list.length === 1) return singleMediaRequirementError(platforms, list[0]!);

  if (list.length > MAX_CAROUSEL_ITEMS) {
    return MESSAGES_ID.CAROUSEL_TOO_MANY_ITEMS;
  }

  for (const ct of list) {
    const isVideo = videoMimeSet.has(ct);
    const isImage = imageMimeSet.has(ct);
    if (!isVideo && !isImage) return MESSAGES_ID.UNSUPPORTED_MIME_TYPE;
  }

  const hasVideo = list.some((ct) => videoMimeSet.has(ct));
  for (const platform of platforms) {
    const carousel = PLATFORM_RULES[platform].carousel;
    if (!carousel) {
      return MESSAGES_ID.CAROUSEL_PLATFORM_NOT_SUPPORTED;
    }
    if (list.length < carousel.minItems || list.length > carousel.maxItems) {
      if (platform === 'pinterest') return MESSAGES_ID.PINTEREST_CAROUSEL_MAX_ITEMS;
      return MESSAGES_ID.CAROUSEL_TOO_MANY_ITEMS;
    }
    if (!carousel.allowVideo && hasVideo) {
      if (platform === 'pinterest') return MESSAGES_ID.PINTEREST_CAROUSEL_IMAGE_ONLY;
      return MESSAGES_ID.MEDIA_TYPE_MISMATCH;
    }
  }

  return null;
}

/** Full selection rule: file validity (when present) + platform compatibility. */
export function validateMediaSelection(
  platforms: readonly Phase1Platform[],
  media: SelectedMedia | null
): string | null {
  if (!media) return mediaRequirementError(platforms, null);
  const fileError = validateMediaFile(media);
  if (fileError) return fileError;
  return mediaRequirementError(platforms, media.contentType);
}

export function validatePlatformOptionsForPost(
  caption: string,
  platforms: readonly Phase1Platform[],
  platformOptions?: PlatformOptions
): string | null {
  for (const platform of platforms) {
    const opts = (platformOptions as Record<string, any> | undefined)?.[platform];
    const mode = opts?.mode;
    const resolved = resolvePlatformCaption(caption, opts);
    // Story captions are optional (D4/D5); other modes require a caption.
    if (mode === 'story' && resolved.trim().length === 0) continue;
    const err = validatePlatformCaption(platform, resolved);
    if (err) return err;
  }
  return null;
}

/**
 * Validates publishing intent/media combinations that cannot be expressed by
 * the generic platform/media matrix (Instagram feed vs Reel vs Story,
 * Facebook post vs Reel vs Story, YouTube Shorts).
 */
export function validatePublishingModeMedia(
  platforms: readonly Phase1Platform[],
  platformOptions: PlatformOptions | undefined,
  contentTypes: readonly string[]
): string | null {
  const isVideo = (ct: string) => videoMimeSet.has(ct);
  const isImage = (ct: string) => imageMimeSet.has(ct);
  const opts = (platformOptions ?? {}) as Record<string, any>;
  const count = contentTypes.length;

  for (const platform of platforms) {
    const mode = opts[platform]?.mode as string | undefined;

    if (platform === 'instagram') {
      const effective = mode ?? 'feed';
      if (effective === 'story' && count !== 1) return MESSAGES_ID.INSTAGRAM_STORY_MEDIA_INVALID;
      if (effective === 'reel' && (count !== 1 || !isVideo(contentTypes[0] ?? ''))) {
        return MESSAGES_ID.PUBLISHING_MODE_INVALID;
      }
      if (effective === 'feed') {
        // Feed supports one image/video or an image-only carousel. A single
        // video is published as a Reel by the Instagram publisher.
        if (count > 1 && !contentTypes.every(isImage)) return MESSAGES_ID.PUBLISHING_MODE_INVALID;
      }
    }

    if (platform === 'facebook') {
      const effective = mode ?? 'post';
      if ((effective === 'story' || effective === 'reel') && count !== 1) {
        return effective === 'story'
          ? MESSAGES_ID.FACEBOOK_STORY_MEDIA_INVALID
          : MESSAGES_ID.FACEBOOK_REEL_VIDEO_REQUIRED;
      }
      if (effective === 'reel' && !isVideo(contentTypes[0] ?? '')) {
        return MESSAGES_ID.FACEBOOK_REEL_VIDEO_REQUIRED;
      }
      if (effective === 'post' && count > 1) {
        if (!contentTypes.every(isImage)) return MESSAGES_ID.MEDIA_TYPE_MISMATCH;
      }
    }
  }
  return null;
}

export const REJECTION_REASON_MAX_LENGTH = 500;
export const REJECTION_REASON_TOO_LONG_MESSAGE = `Alasan penolakan maksimal ${REJECTION_REASON_MAX_LENGTH} karakter.`;

function hasUniqueIds(ids: readonly string[]): boolean {
  return new Set(ids).size === ids.length;
}

export const CreatePostSchema = z
  .object({
    caption: z
      .string({ invalid_type_error: MESSAGES_ID.INVALID_INPUT })
      .trim()
      .max(CAPTION_MAX_LENGTH, CAPTION_TOO_LONG_MESSAGE)
      .optional()
      .default(''),
    scheduledAt: z.string().datetime({ offset: true, message: MESSAGES_ID.INVALID_SCHEDULED_AT }),
    targetAccountIds: z
      .array(z.string().uuid(MESSAGES_ID.INVALID_INPUT))
      .min(1, MESSAGES_ID.TARGET_ACCOUNTS_REQUIRED),
    mediaAssetIds: z.array(z.string().uuid(MESSAGES_ID.INVALID_INPUT)).max(MAX_CAROUSEL_ITEMS).optional().default([]),
    platformOptions: PlatformOptionsSchema.optional().default({}),
    mediaMetadata: MediaMetadataSchema.optional(),
    mediaMetadataList: z.array(MediaMetadataSchema).max(MAX_CAROUSEL_ITEMS).optional(),
    /**
     * Explicit "publish now" intent from the composer. The post is still
     * persisted as a scheduled post; the API dispatches the existing
     * claim/publish/finalize publisher in the background right after commit.
     */
    publishNow: z.boolean().optional().default(false),
  })
  .refine((data) => hasUniqueIds(data.targetAccountIds), {
    path: ['targetAccountIds'],
    message: MESSAGES_ID.INVALID_INPUT,
  });

export type CreatePostInput = z.infer<typeof CreatePostSchema>;

export const CreateDraftSchema = z
  .object({
    caption: z
      .string({ invalid_type_error: MESSAGES_ID.INVALID_INPUT })
      .trim()
      .max(CAPTION_MAX_LENGTH, CAPTION_TOO_LONG_MESSAGE)
      .optional()
      .default(''),
    scheduledAt: z
      .string()
      .datetime({ offset: true, message: MESSAGES_ID.INVALID_SCHEDULED_AT })
      .nullable()
      .optional(),
    targetAccountIds: z
      .array(z.string().uuid(MESSAGES_ID.INVALID_INPUT))
      .optional()
      .default([]),
    mediaAssetIds: z
      .array(z.string().uuid(MESSAGES_ID.INVALID_INPUT))
      .max(MAX_CAROUSEL_ITEMS, MESSAGES_ID.CAROUSEL_TOO_MANY_ITEMS)
      .optional()
      .default([]),
    platformOptions: PlatformOptionsSchema.optional().default({}),
    mediaMetadata: MediaMetadataSchema.optional(),
    mediaMetadataList: z.array(MediaMetadataSchema).max(MAX_CAROUSEL_ITEMS).optional(),
  })
  .superRefine((data, ctx) => {
    if (!hasUniqueIds(data.targetAccountIds)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['targetAccountIds'],
        message: MESSAGES_ID.INVALID_INPUT,
      });
    }
    if (data.caption.length === 0 && data.mediaAssetIds.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['caption'],
        message: MESSAGES_ID.DRAFT_EMPTY,
      });
    }
  });

export type CreateDraftInput = z.infer<typeof CreateDraftSchema>;

export const UpdateDraftSchema = z
  .object({
    caption: z
      .string({ invalid_type_error: MESSAGES_ID.INVALID_INPUT })
      .trim()
      .max(CAPTION_MAX_LENGTH, CAPTION_TOO_LONG_MESSAGE)
      .optional(),
    scheduledAt: z
      .string()
      .datetime({ offset: true, message: MESSAGES_ID.INVALID_SCHEDULED_AT })
      .nullable()
      .optional(),
    targetAccountIds: z
      .array(z.string().uuid(MESSAGES_ID.INVALID_INPUT))
      .optional(),
    mediaAssetIds: z
      .array(z.string().uuid(MESSAGES_ID.INVALID_INPUT))
      .max(MAX_CAROUSEL_ITEMS, MESSAGES_ID.CAROUSEL_TOO_MANY_ITEMS)
      .optional(),
    platformOptions: PlatformOptionsSchema.optional(),
    mediaMetadata: MediaMetadataSchema.optional(),
    mediaMetadataList: z.array(MediaMetadataSchema).max(MAX_CAROUSEL_ITEMS).optional(),
  })
  .superRefine((data, ctx) => {
    const hasAnyField =
      data.caption !== undefined ||
      data.scheduledAt !== undefined ||
      data.targetAccountIds !== undefined ||
      data.mediaAssetIds !== undefined ||
      data.platformOptions !== undefined ||
      data.mediaMetadata !== undefined ||
      data.mediaMetadataList !== undefined;

    if (!hasAnyField) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: MESSAGES_ID.INVALID_INPUT,
      });
      return;
    }

    if (data.targetAccountIds && !hasUniqueIds(data.targetAccountIds)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['targetAccountIds'],
        message: MESSAGES_ID.INVALID_INPUT,
      });
    }

    if (
      data.caption !== undefined &&
      data.caption.length === 0 &&
      data.mediaAssetIds !== undefined &&
      data.mediaAssetIds.length === 0
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['caption'],
        message: MESSAGES_ID.DRAFT_EMPTY,
      });
    }
  });

export type UpdateDraftInput = z.infer<typeof UpdateDraftSchema>;

export const SubmitForApprovalSchema = z.object({
  scheduledAt: z
    .string()
    .datetime({ offset: true, message: MESSAGES_ID.INVALID_SCHEDULED_AT })
    .nullable()
    .optional(),
});

export type SubmitForApprovalInput = z.infer<typeof SubmitForApprovalSchema>;

export const ApprovePostSchema = z
  .object({
    scheduledAt: z
      .string()
      .datetime({ offset: true, message: MESSAGES_ID.INVALID_SCHEDULED_AT })
      .optional(),
    publishNow: z.boolean({ invalid_type_error: MESSAGES_ID.INVALID_INPUT }).optional().default(false),
  })
  .refine((data) => !(data.publishNow && data.scheduledAt !== undefined), {
    path: ['scheduledAt'],
    message: MESSAGES_ID.INVALID_INPUT,
  });

export type ApprovePostInput = z.infer<typeof ApprovePostSchema>;

export const RejectPostSchema = z.object({
  reason: z
    .string({ invalid_type_error: MESSAGES_ID.INVALID_INPUT })
    .trim()
    .max(REJECTION_REASON_MAX_LENGTH, REJECTION_REASON_TOO_LONG_MESSAGE)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
});

export type RejectPostInput = z.infer<typeof RejectPostSchema>;

export const RestCreatePostSchema = z
  .object({
    caption: z
      .string({ invalid_type_error: MESSAGES_ID.INVALID_INPUT })
      .trim()
      .max(CAPTION_MAX_LENGTH, CAPTION_TOO_LONG_MESSAGE)
      .optional()
      .default(''),
    scheduledAt: z
      .string()
      .datetime({ offset: true, message: MESSAGES_ID.INVALID_SCHEDULED_AT })
      .nullable()
      .optional(),
    targetAccountIds: z
      .array(z.string().uuid(MESSAGES_ID.INVALID_INPUT))
      .optional()
      .default([]),
    mediaAssetIds: z
      .array(z.string().uuid(MESSAGES_ID.INVALID_INPUT))
      .max(MAX_CAROUSEL_ITEMS, MESSAGES_ID.CAROUSEL_TOO_MANY_ITEMS)
      .optional()
      .default([]),
    platformOptions: PlatformOptionsSchema.optional().default({}),
    publishNow: z.boolean({ invalid_type_error: MESSAGES_ID.INVALID_INPUT }).optional().default(false),
    status: z.enum(['draft', 'pending_approval', 'scheduled']).optional(),
  })
  .superRefine((data, ctx) => {
    if (!hasUniqueIds(data.targetAccountIds)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['targetAccountIds'],
        message: MESSAGES_ID.INVALID_INPUT,
      });
    }

    const isDraft =
      data.status === 'draft' ||
      (data.status === undefined && !data.publishNow && !data.scheduledAt);

    if (isDraft) {
      if (data.caption.length === 0 && data.mediaAssetIds.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['caption'],
          message: MESSAGES_ID.DRAFT_EMPTY,
        });
      }
      return;
    }

    if (data.caption.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['caption'],
        message: MESSAGES_ID.CAPTION_REQUIRED,
      });
    }

    if (data.targetAccountIds.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['targetAccountIds'],
        message: MESSAGES_ID.TARGET_ACCOUNTS_REQUIRED,
      });
    }

    if (data.status === 'scheduled' && !data.scheduledAt && !data.publishNow) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['scheduledAt'],
        message: MESSAGES_ID.INVALID_SCHEDULED_AT,
      });
    }
  });

export type RestCreatePostInput = z.infer<typeof RestCreatePostSchema>;

export const RestUpdatePostSchema = UpdateDraftSchema;

export type RestUpdatePostInput = z.infer<typeof RestUpdatePostSchema>;

export const SubscribeSchema = z.object({
  email: z.string().trim().email(MESSAGES_ID.INVALID_EMAIL),
});

export type SubscribeInput = z.infer<typeof SubscribeSchema>;

export const TEMPLATE_TITLE_MAX_LENGTH = 120;
export const TEMPLATE_HASHTAGS_MAX_LENGTH = 500;

export const CaptionTemplateSchema = z.object({
  title: z
    .string({ invalid_type_error: MESSAGES_ID.INVALID_INPUT })
    .trim()
    .min(1, MESSAGES_ID.INVALID_INPUT)
    .max(TEMPLATE_TITLE_MAX_LENGTH, MESSAGES_ID.INVALID_INPUT),
  caption: z
    .string({ invalid_type_error: MESSAGES_ID.INVALID_INPUT })
    .trim()
    .min(1, MESSAGES_ID.CAPTION_REQUIRED)
    .max(CAPTION_MAX_LENGTH, CAPTION_TOO_LONG_MESSAGE),
  hashtags: z
    .string({ invalid_type_error: MESSAGES_ID.INVALID_INPUT })
    .trim()
    .max(TEMPLATE_HASHTAGS_MAX_LENGTH, MESSAGES_ID.INVALID_INPUT)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
});

export type CaptionTemplateInput = z.infer<typeof CaptionTemplateSchema>;

export const AnalyticsRangeSchema = z.enum(['7d', '30d', '90d']).default('30d');

export interface NormalizedPostMetrics {
  views: number | null;
  impressions: number | null;
  reach: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
}

export function computeEngagementTotal(metrics: NormalizedPostMetrics): number {
  return [metrics.likes, metrics.comments, metrics.shares, metrics.saves]
    .reduce<number>((total, value) => total + (value ?? 0), 0);
}
