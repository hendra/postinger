import { z } from 'zod';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  ALLOWED_MEDIA_MIME_TYPES,
  ALLOWED_VIDEO_MIME_TYPES,
  FREE_TIER_QUOTAS,
  MESSAGES_ID,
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

export const CreatePostSchema = z.object({
  caption: z.string().max(2200).default(''),
  scheduledAt: z.string().datetime({ offset: true, message: MESSAGES_ID.INVALID_SCHEDULED_AT }),
  targetAccountIds: z
    .array(z.string().uuid(MESSAGES_ID.INVALID_INPUT))
    .min(1, MESSAGES_ID.TARGET_ACCOUNTS_REQUIRED),
  mediaAssetIds: z.array(z.string().uuid(MESSAGES_ID.INVALID_INPUT)).max(1).optional().default([]),
});

export type CreatePostInput = z.infer<typeof CreatePostSchema>;

export const SubscribeSchema = z.object({
  email: z.string().trim().email(MESSAGES_ID.INVALID_EMAIL),
});

export type SubscribeInput = z.infer<typeof SubscribeSchema>;
