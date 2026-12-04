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
    caption: z.string().trim().min(1, MESSAGES_ID.CAPTION_REQUIRED).max(2200, 'Caption maksimal 2200 karakter.'),
    scheduledAt: z.string().datetime({ offset: true, message: MESSAGES_ID.INVALID_SCHEDULED_AT }),
    targetAccountIds: z
      .array(z.string().uuid(MESSAGES_ID.INVALID_INPUT))
      .min(1, MESSAGES_ID.TARGET_ACCOUNTS_REQUIRED),
    mediaAssetIds: z.array(z.string().uuid(MESSAGES_ID.INVALID_INPUT)).max(1).optional().default([]),
    platformOptions: PlatformOptionsSchema.optional().default({}),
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
