import { describe, expect, it } from 'vitest';
import {
  CreatePostSchema,
  FREE_TIER_QUOTAS,
  MESSAGES_ID,
  PHASE1_PLATFORMS,
  PresignUploadSchema,
  SubscribeSchema,
} from './index';

describe('FREE_TIER_QUOTAS & PHASE1_PLATFORMS', () => {
  it('matches exact free tier quota constants', () => {
    expect(FREE_TIER_QUOTAS).toEqual({
      maxAccountsPerPlatform: 1,
      maxScheduledPostsPerMonth: 15,
      maxVideoBytes: 52428800,
      maxImageBytes: 10485760,
    });
  });

  it('defines Phase 1 platforms', () => {
    expect(PHASE1_PLATFORMS).toEqual(['youtube', 'instagram', 'facebook', 'tiktok']);
  });

  it('exposes Bahasa Indonesia messages', () => {
    expect(MESSAGES_ID.QUOTA_POSTS_EXCEEDED).toBeTypeOf('string');
    expect(MESSAGES_ID.FILE_TOO_LARGE_VIDEO).toBeTypeOf('string');
    expect(MESSAGES_ID.FILE_TOO_LARGE_IMAGE).toBeTypeOf('string');
  });
});

describe('PresignUploadSchema', () => {
  it('accepts valid image upload <= 10 MB', () => {
    const res = PresignUploadSchema.safeParse({
      filename: 'promo.jpg',
      contentType: 'image/jpeg',
      sizeBytes: 10 * 1024 * 1024,
    });
    expect(res.success).toBe(true);
  });

  it('rejects image upload > 10 MB', () => {
    const res = PresignUploadSchema.safeParse({
      filename: 'promo.png',
      contentType: 'image/png',
      sizeBytes: 10 * 1024 * 1024 + 1,
    });
    expect(res.success).toBe(false);
  });

  it('accepts valid video upload <= 50 MB', () => {
    const res = PresignUploadSchema.safeParse({
      filename: 'reel.mp4',
      contentType: 'video/mp4',
      sizeBytes: 50 * 1024 * 1024,
    });
    expect(res.success).toBe(true);
  });

  it('rejects video upload > 50 MB', () => {
    const res = PresignUploadSchema.safeParse({
      filename: 'reel.mp4',
      contentType: 'video/mp4',
      sizeBytes: 50 * 1024 * 1024 + 1,
    });
    expect(res.success).toBe(false);
  });

  it('rejects unsupported MIME types', () => {
    const res = PresignUploadSchema.safeParse({
      filename: 'doc.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1024,
    });
    expect(res.success).toBe(false);
  });
});

describe('CreatePostSchema', () => {
  const validUuid = '550e8400-e29b-41d4-a716-446655440000';

  it('accepts a valid scheduled post', () => {
    const res = CreatePostSchema.safeParse({
      caption: 'Halo kreator Indonesia!',
      scheduledAt: '2026-12-10T10:00:00Z',
      targetAccountIds: [validUuid],
      mediaAssetIds: [validUuid],
    });
    expect(res.success).toBe(true);
  });

  it('rejects empty targetAccountIds', () => {
    const res = CreatePostSchema.safeParse({
      caption: 'Halo kreator!',
      scheduledAt: '2026-12-10T10:00:00Z',
      targetAccountIds: [],
    });
    expect(res.success).toBe(false);
  });

  it('rejects invalid ISO scheduledAt', () => {
    const res = CreatePostSchema.safeParse({
      caption: 'Halo kreator!',
      scheduledAt: 'besok jam 10',
      targetAccountIds: [validUuid],
    });
    expect(res.success).toBe(false);
  });
});

describe('SubscribeSchema', () => {
  it('accepts valid email', () => {
    const res = SubscribeSchema.safeParse({ email: 'kreator@postinger.id' });
    expect(res.success).toBe(true);
  });

  it('rejects invalid email', () => {
    const res = SubscribeSchema.safeParse({ email: 'not-an-email' });
    expect(res.success).toBe(false);
  });
});
