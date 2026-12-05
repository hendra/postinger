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

/**
 * Type/size rule for a selected file. Mirrors `PresignUploadSchema` so the
 * composer can reject a file before a pending upload row exists.
 */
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

/**
 * File rule plus platform requirement rule (YouTube/TikTok need video,
 * Instagram needs media, Facebook may be text-only). `null` media means the
 * user selected no file.
 */
export function validateMediaSelection(
  platforms: readonly Phase1Platform[],
  media: SelectedMedia | null
): string | null {
  if (!media) return mediaRequirementError(platforms, null);
  return validateMediaFile(media) ?? mediaRequirementError(platforms, media.contentType);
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

export const PlatformOptionsSchema = z
  .object({
    youtube: YouTubeOptionsSchema.optional(),
    tiktok: TikTokOptionsSchema.optional(),
    instagram: z.object({}).optional(),
    facebook: z.object({}).optional(),
  })
  .strict(MESSAGES_ID.INVALID_INPUT);

export type YouTubeOptions = z.infer<typeof YouTubeOptionsSchema>;
export type TikTokOptions = z.infer<typeof TikTokOptionsSchema>;
export type PlatformOptions = z.infer<typeof PlatformOptionsSchema>;

export function mediaRequirementError(
  platforms: readonly Phase1Platform[],
  contentType: string | null
): string | null {
  const needsVideo = platforms.some((p) => p === 'youtube' || p === 'tiktok');
  const needsMedia = needsVideo || platforms.includes('instagram');
  const isVideo = contentType !== null && videoMimeSet.has(contentType);
  const isImage = contentType !== null && imageMimeSet.has(contentType);

  if (needsMedia && contentType === null) return MESSAGES_ID.MEDIA_REQUIRED;
  if (needsVideo && !isVideo) return MESSAGES_ID.MEDIA_TYPE_MISMATCH;
  if (platforms.includes('instagram') && !isVideo && !isImage) {
    return MESSAGES_ID.MEDIA_TYPE_MISMATCH;
  }
  return null;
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

export const SubscribeSchema = z.object({
  email: z.string().trim().email(MESSAGES_ID.INVALID_EMAIL),
});

export type SubscribeInput = z.infer<typeof SubscribeSchema>;
