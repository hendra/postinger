import { z } from 'zod';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  ALLOWED_MEDIA_MIME_TYPES,
  ALLOWED_VIDEO_MIME_TYPES,
  FREE_TIER_QUOTAS,
  MESSAGES_ID,
  type Phase1Platform,
} from './constants';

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
});

export const TikTokOptionsSchema = z.object({
  privacyLevel: z.enum(
    ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'],
    { errorMap: () => ({ message: MESSAGES_ID.TIKTOK_PRIVACY_REQUIRED }) }
  ),
  disableComment: z.boolean({ invalid_type_error: MESSAGES_ID.INVALID_INPUT }).default(false),
  disableDuet: z.boolean({ invalid_type_error: MESSAGES_ID.INVALID_INPUT }).default(false),
  disableStitch: z.boolean({ invalid_type_error: MESSAGES_ID.INVALID_INPUT }).default(false),
});

export const ThreadsOptionsSchema = z.object({}).strict(MESSAGES_ID.INVALID_INPUT);

export const PinterestOptionsSchema = z.object({
  boardId: z.string({ required_error: MESSAGES_ID.PINTEREST_BOARD_REQUIRED, invalid_type_error: MESSAGES_ID.INVALID_INPUT })
    .trim()
    .min(1, MESSAGES_ID.PINTEREST_BOARD_REQUIRED),
  link: z.string({ required_error: MESSAGES_ID.PINTEREST_LINK_REQUIRED, invalid_type_error: MESSAGES_ID.INVALID_INPUT })
    .trim()
    .url(MESSAGES_ID.PINTEREST_LINK_INVALID)
    .refine((v) => v.toLowerCase().startsWith('https://'), MESSAGES_ID.PINTEREST_LINK_INVALID),
  title: z.string({ invalid_type_error: MESSAGES_ID.INVALID_INPUT }).trim().max(100).optional(),
});

export const PlatformOptionsSchema = z
  .object({
    youtube: YouTubeOptionsSchema.optional(),
    tiktok: TikTokOptionsSchema.optional(),
    instagram: z.object({}).optional(),
    facebook: z.object({}).optional(),
    threads: ThreadsOptionsSchema.optional(),
    pinterest: PinterestOptionsSchema.optional(),
  })
  .strict(MESSAGES_ID.INVALID_INPUT);

export type YouTubeOptions = z.infer<typeof YouTubeOptionsSchema>;
export type TikTokOptions = z.infer<typeof TikTokOptionsSchema>;
export type ThreadsOptions = z.infer<typeof ThreadsOptionsSchema>;
export type PinterestOptions = z.infer<typeof PinterestOptionsSchema>;
export type PlatformOptions = z.infer<typeof PlatformOptionsSchema>;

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
export function mediaRequirementError(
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

export const CreatePostSchema = z
  .object({
    caption: z
      .string()
      .trim()
      .min(1, MESSAGES_ID.CAPTION_REQUIRED)
      .max(CAPTION_MAX_LENGTH, CAPTION_TOO_LONG_MESSAGE),
    scheduledAt: z.string().datetime({ offset: true, message: MESSAGES_ID.INVALID_SCHEDULED_AT }),
    targetAccountIds: z
      .array(z.string().uuid(MESSAGES_ID.INVALID_INPUT))
      .min(1, MESSAGES_ID.TARGET_ACCOUNTS_REQUIRED),
    mediaAssetIds: z.array(z.string().uuid(MESSAGES_ID.INVALID_INPUT)).max(1).optional().default([]),
    platformOptions: PlatformOptionsSchema.optional().default({}),
    /**
     * Explicit "publish now" intent from the composer. The post is still
     * persisted as a scheduled post; the API dispatches the existing
     * claim/publish/finalize publisher in the background right after commit.
     */
    publishNow: z.boolean().optional().default(false),
  })
  .refine((data) => new Set(data.targetAccountIds).size === data.targetAccountIds.length, {
    path: ['targetAccountIds'],
    message: MESSAGES_ID.INVALID_INPUT,
  });

export type CreatePostInput = z.infer<typeof CreatePostSchema>;

export const RestCreatePostSchema = z
  .object({
    caption: z
      .string()
      .trim()
      .min(1, MESSAGES_ID.CAPTION_REQUIRED)
      .max(CAPTION_MAX_LENGTH, CAPTION_TOO_LONG_MESSAGE),
    scheduledAt: z.string().datetime({ offset: true, message: MESSAGES_ID.INVALID_SCHEDULED_AT }).optional(),
    targetAccountIds: z
      .array(z.string().uuid(MESSAGES_ID.INVALID_INPUT))
      .min(1, MESSAGES_ID.TARGET_ACCOUNTS_REQUIRED),
    mediaAssetIds: z.array(z.string().uuid(MESSAGES_ID.INVALID_INPUT)).max(1).optional().default([]),
    platformOptions: PlatformOptionsSchema.optional().default({}),
    publishNow: z.boolean().optional().default(false),
  })
  .refine((data) => new Set(data.targetAccountIds).size === data.targetAccountIds.length, {
    path: ['targetAccountIds'],
    message: MESSAGES_ID.INVALID_INPUT,
  });

export type RestCreatePostInput = z.infer<typeof RestCreatePostSchema>;

export const RestUpdatePostSchema = z
  .object({
    caption: z
      .string()
      .trim()
      .min(1, MESSAGES_ID.CAPTION_REQUIRED)
      .max(CAPTION_MAX_LENGTH, CAPTION_TOO_LONG_MESSAGE)
      .optional(),
    scheduledAt: z.string().datetime({ offset: true, message: MESSAGES_ID.INVALID_SCHEDULED_AT }).optional(),
  })
  .refine((data) => data.caption !== undefined || data.scheduledAt !== undefined, {
    message: MESSAGES_ID.INVALID_INPUT,
  });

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
