import { describe, expect, it } from 'bun:test';
import {
  ApprovePostSchema,
  CAPTION_MAX_LENGTH,
  CAPTION_TOO_LONG_MESSAGE,
  CreateDraftSchema,
  CreatePostSchema,
  FREE_TIER_QUOTAS,
  MAX_BULK_CSV_ROWS,
  MESSAGES_ID,
  PHASE1_PLATFORMS,
  POST_STATUSES,
  PlatformOptionsSchema,
  PresignUploadSchema,
  RejectPostSchema,
  RestCreatePostSchema,
  RestUpdatePostSchema,
  SubmitForApprovalSchema,
  SubscribeSchema,
  UpdateDraftSchema,
  mediaRequirementError,
  validateCaption,
  validateMediaFile,
  validateMediaSelection,
  validatePlatformOptionsForPost,
  validatePublishingModeMedia,
} from './index';

describe('FREE_TIER_QUOTAS & PHASE1_PLATFORMS', () => {
  it('matches exact free tier quota constants', () => {
    expect(FREE_TIER_QUOTAS).toEqual({
      maxAccountsPerPlatform: 3,
      maxScheduledPostsPerMonth: null,
      maxUploadsPending: 10,
      maxVideoBytes: 52428800,
      maxImageBytes: 10485760,
    });
  });

  it('defines Phase 1 platforms', () => {
    expect(PHASE1_PLATFORMS).toEqual(['youtube', 'instagram', 'facebook', 'tiktok', 'threads', 'pinterest']);
  });

  it('sets MAX_BULK_CSV_ROWS to 20', () => {
    expect(MAX_BULK_CSV_ROWS).toBe(20);
  });

  it('exposes Bahasa Indonesia messages', () => {
    expect(MESSAGES_ID.QUOTA_UPLOADS_EXCEEDED).toBeTypeOf('string');
    expect(MESSAGES_ID.QUOTA_ACCOUNTS_EXCEEDED).toBeTypeOf('string');
    expect(MESSAGES_ID.DAILY_PUBLISH_LIMIT_REACHED).toBeTypeOf('string');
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
    const res = SubscribeSchema.safeParse({ email: 'kreator@jadwaloka.id' });
    expect(res.success).toBe(true);
  });

  it('rejects invalid email', () => {
    const res = SubscribeSchema.safeParse({ email: 'not-an-email' });
    expect(res.success).toBe(false);
  });
});

const UUID = '550e8400-e29b-41d4-a716-446655440000';

describe('PlatformOptionsSchema', () => {
  it('rejects youtube options without a title', () => {
    expect(PlatformOptionsSchema.safeParse({ youtube: {} }).success).toBe(false);
  });

  it('rejects tiktok options without privacyLevel', () => {
    expect(PlatformOptionsSchema.safeParse({ tiktok: {} }).success).toBe(false);
  });

  it('accepts the Phase 1 option set', () => {
    expect(
      PlatformOptionsSchema.safeParse({
        youtube: { title: 'Cara bikin konten', privacyStatus: 'private' },
        tiktok: { privacyLevel: 'SELF_ONLY', disableComment: true, musicConsent: true },
      }).success
    ).toBe(true);
  });

  it('accepts threads and pinterest options', () => {
    expect(PlatformOptionsSchema.safeParse({ threads: {} }).success).toBe(true);
    expect(
      PlatformOptionsSchema.safeParse({
        pinterest: { boardId: '123', link: 'https://jadwaloka.id/promo', title: 'Promo' },
      }).success
    ).toBe(true);
  });

  it('rejects pinterest options without board/link and invalid links', () => {
    expect(PlatformOptionsSchema.safeParse({ pinterest: { link: 'https://jadwaloka.id' } }).success).toBe(false);
    expect(PlatformOptionsSchema.safeParse({ pinterest: { boardId: '123' } }).success).toBe(false);
    expect(PlatformOptionsSchema.safeParse({ pinterest: { boardId: '123', link: 'http://jadwaloka.id' } }).success).toBe(false);
    expect(PlatformOptionsSchema.safeParse({ pinterest: { boardId: '123', link: 'not-a-url' } }).success).toBe(false);
  });

  it('returns Bahasa Indonesia messages for invalid option values', () => {
    const messagesFor = (input: unknown) => {
      const res = PlatformOptionsSchema.safeParse(
        input as Parameters<typeof PlatformOptionsSchema.safeParse>[0]
      );
      return res.success ? [] : res.error.issues.map((issue) => issue.message);
    };

    expect(messagesFor({ youtube: {} })).toEqual([MESSAGES_ID.YOUTUBE_TITLE_INVALID]);
    expect(messagesFor({ youtube: { title: 123 } })).toEqual([MESSAGES_ID.INVALID_INPUT]);
    expect(messagesFor({ youtube: { title: '' } })).toEqual([
      MESSAGES_ID.YOUTUBE_TITLE_INVALID,
    ]);
    expect(messagesFor({ youtube: { title: 'a'.repeat(101) } })).toEqual([
      MESSAGES_ID.YOUTUBE_TITLE_INVALID,
    ]);
    expect(messagesFor({ youtube: { title: 'Judul', description: 123 } })).toEqual([
      MESSAGES_ID.INVALID_INPUT,
    ]);
    expect(messagesFor({ youtube: { title: 'Judul', description: 'a'.repeat(5001) } })).toEqual([
      MESSAGES_ID.YOUTUBE_DESCRIPTION_TOO_LONG,
    ]);
    expect(messagesFor({ youtube: { title: 'Judul', privacyStatus: 'secret' } })).toEqual([
      MESSAGES_ID.YOUTUBE_PRIVACY_INVALID,
    ]);
    expect(messagesFor({ tiktok: { privacyLevel: 'ENEMIES', musicConsent: true } })).toEqual([
      MESSAGES_ID.TIKTOK_PRIVACY_REQUIRED,
    ]);
    expect(messagesFor({ tiktok: { disableComment: 'yes', musicConsent: true } })).toEqual([
      MESSAGES_ID.TIKTOK_PRIVACY_REQUIRED,
      MESSAGES_ID.INVALID_INPUT,
    ]);
    expect(messagesFor({ foo: 1 })).toEqual([MESSAGES_ID.INVALID_INPUT]);
  });
});

describe('CreatePostSchema platform options and uniqueness', () => {
  it('rejects duplicate targetAccountIds', () => {
    const res = CreatePostSchema.safeParse({
      caption: 'Halo',
      scheduledAt: '2026-12-10T10:00:00Z',
      targetAccountIds: [UUID, UUID],
    });
    expect(res.success).toBe(false);
  });

  it('accepts multiple media assets up to 10', () => {
    const res = CreatePostSchema.safeParse({
      caption: 'Halo',
      scheduledAt: '2026-12-10T10:00:00Z',
      targetAccountIds: [UUID],
      mediaAssetIds: [UUID, '550e8400-e29b-41d4-a716-446655440001'],
    });
    expect(res.success).toBe(true);
  });

  it('accepts platformOptions keyed by platform', () => {
    const res = CreatePostSchema.safeParse({
      caption: 'Halo',
      scheduledAt: '2026-12-10T10:00:00Z',
      targetAccountIds: [UUID],
      platformOptions: { youtube: { title: 'Judul', privacyStatus: 'public' } },
    });
    expect(res.success).toBe(true);
  });

  it('accepts up to 10 mediaAssetIds and rejects 11', () => {
    const tenIds = Array.from({ length: 10 }, (_, i) => `550e8400-e29b-41d4-a716-44665544000${i}`);
    expect(CreatePostSchema.safeParse({
      caption: 'Carousel',
      scheduledAt: '2026-12-10T10:00:00Z',
      targetAccountIds: [UUID],
      mediaAssetIds: tenIds,
    }).success).toBe(true);

    expect(CreatePostSchema.safeParse({
      caption: 'Too many',
      scheduledAt: '2026-12-10T10:00:00Z',
      targetAccountIds: [UUID],
      mediaAssetIds: [...tenIds, '550e8400-e29b-41d4-a716-446655440010'],
    }).success).toBe(false);
  });

  it('validates UploadFromUrlSchema requires https URL', async () => {
    const { UploadFromUrlSchema } = await import('./index');
    expect(UploadFromUrlSchema.safeParse({ url: 'https://cdn.example.com/a.jpg' }).success).toBe(true);
    expect(UploadFromUrlSchema.safeParse({ url: 'http://cdn.example.com/a.jpg' }).success).toBe(false);
    expect(UploadFromUrlSchema.safeParse({ url: 'not-a-url' }).success).toBe(false);
  });
});

describe('analytics shared contract', () => {
  it('accepts supported analytics ranges and rejects unknown ranges', async () => {
    const { AnalyticsRangeSchema } = await import('./index');
    expect(AnalyticsRangeSchema.parse(undefined)).toBe('30d');
    expect(AnalyticsRangeSchema.parse('7d')).toBe('7d');
    expect(AnalyticsRangeSchema.safeParse('365d').success).toBe(false);
  });

  it('sums only supported engagement metrics', async () => {
    const { computeEngagementTotal } = await import('./index');
    expect(computeEngagementTotal({
      views: null,
      impressions: null,
      reach: null,
      likes: 10,
      comments: 2,
      shares: null,
      saves: 3,
    })).toBe(15);
  });
});

describe('mediaRequirementError', () => {
  it('rejects YouTube with an image (no supported image-post path)', () => {
    expect(mediaRequirementError(['youtube'], 'image/jpeg')).toBe(
      MESSAGES_ID.YOUTUBE_IMAGE_NOT_SUPPORTED
    );
  });

  it('rejects Instagram with no media', () => {
    expect(mediaRequirementError(['instagram'], null)).toBe(MESSAGES_ID.INSTAGRAM_MEDIA_REQUIRED);
  });

  it('allows Facebook with no media', () => {
    expect(mediaRequirementError(['facebook'], null)).toBeNull();
  });

  it('allows a video for mixed YouTube and Instagram', () => {
    expect(mediaRequirementError(['youtube', 'instagram'], 'video/mp4')).toBeNull();
  });

  it('rejects an image for mixed YouTube and Instagram', () => {
    expect(mediaRequirementError(['youtube', 'instagram'], 'image/png')).toBe(
      MESSAGES_ID.YOUTUBE_IMAGE_NOT_SUPPORTED
    );
  });

  it('rejects TikTok image but allows TikTok video', () => {
    expect(mediaRequirementError(['tiktok'], 'image/png')).toBe(MESSAGES_ID.TIKTOK_VIDEO_REQUIRED);
    expect(mediaRequirementError(['tiktok'], 'video/mp4')).toBeNull();
  });

  it('rejects Instagram+TikTok mixed selection with an image', () => {
    expect(mediaRequirementError(['instagram', 'tiktok'], 'image/jpeg')).toBe(
      MESSAGES_ID.TIKTOK_VIDEO_REQUIRED
    );
  });

  it('rejects YouTube/TikTok mixed selection with an image', () => {
    expect(mediaRequirementError(['youtube', 'tiktok'], 'image/webp')).toBe(
      MESSAGES_ID.YOUTUBE_IMAGE_NOT_SUPPORTED
    );
  });

  it('rejects mixed images/videos for Instagram carousel and allows image-only', () => {
    expect(mediaRequirementError(['instagram'], ['image/jpeg', 'video/mp4', 'image/jpeg'])).toBe(
      MESSAGES_ID.MEDIA_TYPE_MISMATCH
    );
    expect(mediaRequirementError(['instagram'], Array(10).fill('image/jpeg'))).toBeNull();
  });

  it('rejects >10 items for Instagram carousel', () => {
    expect(mediaRequirementError(['instagram'], Array(11).fill('image/jpeg'))).toBe(
      MESSAGES_ID.CAROUSEL_TOO_MANY_ITEMS
    );
  });

  it('allows 2-5 images for Pinterest carousel and rejects >5 or videos', () => {
    expect(mediaRequirementError(['pinterest'], ['image/jpeg', 'image/png'])).toBeNull();
    expect(mediaRequirementError(['pinterest'], Array(5).fill('image/jpeg'))).toBeNull();
    expect(mediaRequirementError(['pinterest'], Array(6).fill('image/jpeg'))).toBe(
      MESSAGES_ID.PINTEREST_CAROUSEL_MAX_ITEMS
    );
    expect(mediaRequirementError(['pinterest'], ['image/jpeg', 'video/mp4'])).toBe(
      MESSAGES_ID.PINTEREST_CAROUSEL_IMAGE_ONLY
    );
  });

  it('strictly rejects carousel if any selected platform does not support it', () => {
    expect(mediaRequirementError(['instagram', 'pinterest'], Array(6).fill('image/jpeg'))).toBe(
      MESSAGES_ID.PINTEREST_CAROUSEL_MAX_ITEMS
    );
    expect(mediaRequirementError(['instagram', 'facebook'], ['image/jpeg', 'image/jpeg'])).toBeNull();
    expect(mediaRequirementError(['instagram', 'threads'], ['image/jpeg', 'image/jpeg'])).toBe(
      MESSAGES_ID.CAROUSEL_PLATFORM_NOT_SUPPORTED
    );
  });

  it('requires video when YouTube or TikTok is selected without media', () => {
    expect(mediaRequirementError(['youtube'], null)).toBe(MESSAGES_ID.YOUTUBE_VIDEO_REQUIRED);
    expect(mediaRequirementError(['tiktok'], null)).toBe(MESSAGES_ID.TIKTOK_VIDEO_REQUIRED);
  });

  it('requires media for pinterest but allows supported image/video', () => {
    expect(mediaRequirementError(['pinterest'], null)).toBe(MESSAGES_ID.PINTEREST_MEDIA_REQUIRED);
    expect(mediaRequirementError(['pinterest'], 'image/png')).toBeNull();
    expect(mediaRequirementError(['pinterest'], 'video/mp4')).toBeNull();
  });

  it('allows threads text post and rejects unsupported threads media type', () => {
    expect(mediaRequirementError(['threads'], null)).toBeNull();
    expect(mediaRequirementError(['threads'], 'image/jpeg')).toBeNull();
    expect(mediaRequirementError(['threads'], 'video/mp4')).toBeNull();
    expect(mediaRequirementError(['threads'], 'application/pdf')).toBe(MESSAGES_ID.THREADS_IMAGE_NOT_SUPPORTED);
  });
});

describe('validateMediaFile', () => {
  it('rejects unsupported MIME types', () => {
    expect(validateMediaFile({ contentType: 'application/pdf', sizeBytes: 100 })).toBe(
      MESSAGES_ID.UNSUPPORTED_MIME_TYPE
    );
  });

  it('enforces image and video size limits', () => {
    expect(validateMediaFile({ contentType: 'image/jpeg', sizeBytes: FREE_TIER_QUOTAS.maxImageBytes })).toBeNull();
    expect(validateMediaFile({ contentType: 'image/jpeg', sizeBytes: FREE_TIER_QUOTAS.maxImageBytes + 1 })).toBe(
      MESSAGES_ID.FILE_TOO_LARGE_IMAGE
    );
    expect(validateMediaFile({ contentType: 'video/mp4', sizeBytes: FREE_TIER_QUOTAS.maxVideoBytes })).toBeNull();
    expect(validateMediaFile({ contentType: 'video/mp4', sizeBytes: FREE_TIER_QUOTAS.maxVideoBytes + 1 })).toBe(
      MESSAGES_ID.FILE_TOO_LARGE_VIDEO
    );
  });

  it('rejects zero/invalid sizes', () => {
    expect(validateMediaFile({ contentType: 'image/png', sizeBytes: 0 })).toBe(MESSAGES_ID.INVALID_INPUT);
  });
});

describe('validateMediaSelection', () => {
  it('allows Facebook-only text post', () => {
    expect(validateMediaSelection(['facebook'], null)).toBeNull();
  });

  it('validates file type before platform compatibility', () => {
    expect(validateMediaSelection(['facebook'], { contentType: 'application/pdf', sizeBytes: 10 })).toBe(
      MESSAGES_ID.UNSUPPORTED_MIME_TYPE
    );
  });

  it('rejects oversized image before upload', () => {
    expect(
      validateMediaSelection(['instagram'], { contentType: 'image/png', sizeBytes: FREE_TIER_QUOTAS.maxImageBytes + 1 })
    ).toBe(MESSAGES_ID.FILE_TOO_LARGE_IMAGE);
  });
});

describe('validateCaption (shared client/server rule)', () => {
  it('rejects captions that are empty after trimming', () => {
    expect(validateCaption('')).toBe(MESSAGES_ID.CAPTION_REQUIRED);
    expect(validateCaption('   \n\t ')).toBe(MESSAGES_ID.CAPTION_REQUIRED);
  });

  it('accepts a caption of exactly the maximum length', () => {
    expect(CAPTION_MAX_LENGTH).toBe(2200);
    expect(validateCaption('a'.repeat(CAPTION_MAX_LENGTH))).toBeNull();
  });

  it('rejects a caption over the maximum length', () => {
    expect(validateCaption('a'.repeat(CAPTION_MAX_LENGTH + 1))).toBe(CAPTION_TOO_LONG_MESSAGE);
  });

  it('matches CreatePostSchema length rules while caption requiredness is target-aware', () => {
    const inputs = ['Halo', 'a'.repeat(CAPTION_MAX_LENGTH + 1)];
    for (const caption of inputs) {
      const schema = CreatePostSchema.safeParse({
        caption,
        scheduledAt: '2026-12-10T10:00:00Z',
        targetAccountIds: ['550e8400-e29b-41d4-a716-446655440000'],
      });
      expect(schema.success).toBe(validateCaption(caption) === null);
    }
    // Story posts may omit the caption; the schema accepts an empty caption and
    // publish-time validation requires one only for non-Story targets.
    const empty = CreatePostSchema.safeParse({
      caption: '',
      scheduledAt: '2026-12-10T10:00:00Z',
      targetAccountIds: ['550e8400-e29b-41d4-a716-446655440000'],
    });
    expect(empty.success).toBe(true);
  });
});

describe('validateMediaFile', () => {
  it('rejects unsupported MIME types with the shared message', () => {
    expect(validateMediaFile({ contentType: 'application/pdf', sizeBytes: 1024 })).toBe(
      MESSAGES_ID.UNSUPPORTED_MIME_TYPE
    );
  });

  it('rejects images over 10 MB and accepts exactly 10 MB', () => {
    expect(
      validateMediaFile({ contentType: 'image/jpeg', sizeBytes: FREE_TIER_QUOTAS.maxImageBytes })
    ).toBeNull();
    expect(
      validateMediaFile({ contentType: 'image/png', sizeBytes: FREE_TIER_QUOTAS.maxImageBytes + 1 })
    ).toBe(MESSAGES_ID.FILE_TOO_LARGE_IMAGE);
  });

  it('rejects videos over 50 MB and accepts QuickTime and WebM', () => {
    expect(
      validateMediaFile({ contentType: 'video/mp4', sizeBytes: FREE_TIER_QUOTAS.maxVideoBytes })
    ).toBeNull();
    expect(
      validateMediaFile({ contentType: 'video/quicktime', sizeBytes: 1024 })
    ).toBeNull();
    expect(
      validateMediaFile({ contentType: 'video/webm', sizeBytes: 1024 })
    ).toBeNull();
    expect(
      validateMediaFile({ contentType: 'video/mp4', sizeBytes: FREE_TIER_QUOTAS.maxVideoBytes + 1 })
    ).toBe(MESSAGES_ID.FILE_TOO_LARGE_VIDEO);
  });

  it('rejects empty and non-finite sizes', () => {
    expect(validateMediaFile({ contentType: 'image/webp', sizeBytes: 0 })).toBe(
      MESSAGES_ID.INVALID_INPUT
    );
    expect(validateMediaFile({ contentType: 'image/webp', sizeBytes: Number.NaN })).toBe(
      MESSAGES_ID.INVALID_INPUT
    );
  });
});

describe('validateMediaSelection (file + platform rules)', () => {
  it('allows Facebook text-only posts', () => {
    expect(validateMediaSelection(['facebook'], null)).toBeNull();
  });

  it('requires media for Instagram, YouTube and TikTok', () => {
    expect(validateMediaSelection(['instagram'], null)).toBe(MESSAGES_ID.INSTAGRAM_MEDIA_REQUIRED);
    expect(validateMediaSelection(['youtube'], null)).toBe(MESSAGES_ID.YOUTUBE_VIDEO_REQUIRED);
    expect(validateMediaSelection(['tiktok'], null)).toBe(MESSAGES_ID.TIKTOK_VIDEO_REQUIRED);
  });

  it('rejects an unsupported file before any platform rule runs', () => {
    expect(
      validateMediaSelection(['facebook'], { contentType: 'application/pdf', sizeBytes: 1024 })
    ).toBe(MESSAGES_ID.UNSUPPORTED_MIME_TYPE);
  });

  it('rejects a YouTube image and accepts a YouTube video', () => {
    expect(
      validateMediaSelection(['youtube'], { contentType: 'image/jpeg', sizeBytes: 1024 })
    ).toBe(MESSAGES_ID.YOUTUBE_IMAGE_NOT_SUPPORTED);
    expect(
      validateMediaSelection(['youtube'], { contentType: 'video/mp4', sizeBytes: 1024 })
    ).toBeNull();
  });
});

describe('CreatePostSchema publishNow intent', () => {
  it('defaults publishNow to false so scheduled posts are unchanged', () => {
    const res = CreatePostSchema.safeParse({
      caption: 'Halo',
      scheduledAt: '2026-12-10T10:00:00Z',
      targetAccountIds: ['550e8400-e29b-41d4-a716-446655440000'],
    });
    expect(res.success).toBe(true);
    expect(res.success && res.data.publishNow).toBe(false);
  });

  it('accepts an explicit publishNow=true intent', () => {
    const res = CreatePostSchema.safeParse({
      caption: 'Halo',
      scheduledAt: '2026-12-10T10:00:00Z',
      targetAccountIds: ['550e8400-e29b-41d4-a716-446655440000'],
      publishNow: true,
    });
    expect(res.success).toBe(true);
    expect(res.success && res.data.publishNow).toBe(true);
  });
});

describe('Platform options compliance (TASK-PLATFORM-RULES)', () => {
  it('TikTok rejects SELF_ONLY with branded_content/both and requires musicConsent', () => {
    expect(
      PlatformOptionsSchema.safeParse({
        tiktok: { privacyLevel: 'SELF_ONLY', commercialContent: 'branded_content', musicConsent: true },
      }).success
    ).toBe(false);
    expect(
      PlatformOptionsSchema.safeParse({
        tiktok: { privacyLevel: 'SELF_ONLY', commercialContent: 'both', musicConsent: true },
      }).success
    ).toBe(false);
    expect(
      PlatformOptionsSchema.safeParse({
        tiktok: { privacyLevel: 'PUBLIC_TO_EVERYONE', commercialContent: 'none', musicConsent: false },
      }).success
    ).toBe(false);
    // Omitted musicConsent must be rejected at schema/API boundary.
    const missing = PlatformOptionsSchema.safeParse({
      tiktok: { privacyLevel: 'PUBLIC_TO_EVERYONE', commercialContent: 'none' },
    });
    expect(missing.success).toBe(false);
    if (!missing.success) {
      expect(missing.error.issues.some((i) => i.message === MESSAGES_ID.TIKTOK_MUSIC_CONSENT_REQUIRED)).toBe(true);
    }
    expect(
      PlatformOptionsSchema.safeParse({
        tiktok: { privacyLevel: 'PUBLIC_TO_EVERYONE', commercialContent: 'your_brand', musicConsent: true, captionOverride: 'short' },
      }).success
    ).toBe(true);
  });

  it('Threads validates topicTag and captionOverride', () => {
    expect(PlatformOptionsSchema.safeParse({ threads: { topicTag: 'tech.news' } }).success).toBe(false);
    expect(PlatformOptionsSchema.safeParse({ threads: { topicTag: 'a&b' } }).success).toBe(false);
    expect(PlatformOptionsSchema.safeParse({ threads: { captionOverride: 'a'.repeat(501) } }).success).toBe(false);
    expect(
      PlatformOptionsSchema.safeParse({
        threads: { replyControl: 'accounts_you_follow', altText: 'Alt', topicTag: 'AI Tools' },
      }).success
    ).toBe(true);
  });

  it('YouTube defaults selfDeclaredMadeForKids to false and validates tags length', () => {
    const parsed = PlatformOptionsSchema.safeParse({ youtube: { title: 'Judul' } });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect((parsed.data.youtube as any).selfDeclaredMadeForKids).toBe(false);
    }
    expect(
      PlatformOptionsSchema.safeParse({ youtube: { title: 'Judul', tags: ['tech', 'coding'] } }).success
    ).toBe(true);
    const longTags = ['a'.repeat(200), 'b'.repeat(200), 'c'.repeat(200)];
    expect(PlatformOptionsSchema.safeParse({ youtube: { title: 'Judul', tags: longTags } }).success).toBe(false);
  });

  it('Pinterest rejects captionOverride/altText over 500 chars', () => {
    expect(
      PlatformOptionsSchema.safeParse({ pinterest: { boardId: 'b1', link: 'https://jadwaloka.id', captionOverride: 'a'.repeat(501) } }).success
    ).toBe(false);
    expect(
      PlatformOptionsSchema.safeParse({ pinterest: { boardId: 'b1', link: 'https://jadwaloka.id', altText: 'a'.repeat(501) } }).success
    ).toBe(false);
  });

  it('validatePlatformOptionsForPost enforces per-platform caption overrides', async () => {
    const { validatePlatformOptionsForPost } = await import('./index');
    const long = 'a'.repeat(600);
    expect(validatePlatformOptionsForPost(long, ['threads'], {})).toBeTypeOf('string');
    expect(validatePlatformOptionsForPost(long, ['threads'], { threads: { captionOverride: 'ok' } })).toBeNull();
  });
});

describe('POST_STATUSES & draft/approval MESSAGES_ID', () => {
  it('includes draft and pending_approval in POST_STATUSES', () => {
    expect(POST_STATUSES).toEqual([
      'draft',
      'pending_approval',
      'scheduled',
      'processing',
      'published',
      'partial_failed',
      'failed',
      'cancelled',
    ]);
  });

  it('exposes draft and approval Bahasa Indonesia messages', () => {
    expect(MESSAGES_ID.DRAFT_SAVED).toBeTypeOf('string');
    expect(MESSAGES_ID.SUBMITTED_FOR_APPROVAL).toBeTypeOf('string');
    expect(MESSAGES_ID.POST_APPROVED).toBeTypeOf('string');
    expect(MESSAGES_ID.POST_REJECTED).toBeTypeOf('string');
    expect(MESSAGES_ID.APPROVAL_REQUIRED).toBeTypeOf('string');
    expect(MESSAGES_ID.DRAFT_EMPTY).toBeTypeOf('string');
  });
});

describe('CreateDraftSchema & UpdateDraftSchema', () => {
  it('accepts caption-only draft with empty targets and no scheduledAt', () => {
    const res = CreateDraftSchema.safeParse({
      caption: 'Ide konten minggu depan',
      targetAccountIds: [],
    });
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.targetAccountIds).toEqual([]);
      expect(res.data.mediaAssetIds).toEqual([]);
    }
  });

  it('accepts media-only draft with empty caption', () => {
    const res = CreateDraftSchema.safeParse({
      caption: '',
      mediaAssetIds: [UUID],
    });
    expect(res.success).toBe(true);
  });

  it('accepts platformOptions with 0 targets and nullable scheduledAt', () => {
    const res = CreateDraftSchema.safeParse({
      caption: 'Draft YouTube',
      scheduledAt: null,
      targetAccountIds: [],
      platformOptions: {
        youtube: { title: 'Judul Draft' },
      },
    });
    expect(res.success).toBe(true);
  });

  it('rejects completely empty drafts', () => {
    expect(CreateDraftSchema.safeParse({ caption: '', mediaAssetIds: [] }).success).toBe(false);
    expect(CreateDraftSchema.safeParse({ caption: '   ', mediaAssetIds: [] }).success).toBe(false);
    expect(CreateDraftSchema.safeParse({}).success).toBe(false);
  });

  it('rejects duplicate targetAccountIds in CreateDraftSchema', () => {
    expect(
      CreateDraftSchema.safeParse({
        caption: 'Draft',
        targetAccountIds: [UUID, UUID],
      }).success
    ).toBe(false);
  });

  it('validates UpdateDraftSchema partial updates and rejects empty payload', () => {
    expect(UpdateDraftSchema.safeParse({}).success).toBe(false);
    expect(UpdateDraftSchema.safeParse({ caption: '', mediaAssetIds: [] }).success).toBe(false);
    expect(UpdateDraftSchema.safeParse({ caption: 'Revisi caption' }).success).toBe(true);
    expect(UpdateDraftSchema.safeParse({ scheduledAt: null }).success).toBe(true);
    expect(UpdateDraftSchema.safeParse({ targetAccountIds: [] }).success).toBe(true);
    expect(UpdateDraftSchema.safeParse({ mediaAssetIds: [UUID] }).success).toBe(true);
    expect(UpdateDraftSchema.safeParse({ platformOptions: { threads: {} } }).success).toBe(true);
    expect(UpdateDraftSchema.safeParse({ targetAccountIds: [UUID, UUID] }).success).toBe(false);
  });
});

describe('Approval schemas (SubmitForApproval, ApprovePost, RejectPost)', () => {
  it('SubmitForApprovalSchema accepts empty, null, or valid ISO scheduledAt and rejects invalid ISO', () => {
    expect(SubmitForApprovalSchema.safeParse({}).success).toBe(true);
    expect(SubmitForApprovalSchema.safeParse({ scheduledAt: null }).success).toBe(true);
    expect(
      SubmitForApprovalSchema.safeParse({ scheduledAt: '2026-12-10T10:00:00Z' }).success
    ).toBe(true);
    expect(SubmitForApprovalSchema.safeParse({ scheduledAt: 'besok' }).success).toBe(false);
  });

  it('ApprovePostSchema accepts scheduledAt, publishNow, or empty; rejects mutually exclusive or invalid ISO', () => {
    expect(ApprovePostSchema.safeParse({ scheduledAt: '2026-12-10T10:00:00Z' }).success).toBe(true);
    expect(ApprovePostSchema.safeParse({ publishNow: true }).success).toBe(true);
    expect(ApprovePostSchema.safeParse({}).success).toBe(true);
    expect(
      ApprovePostSchema.safeParse({ publishNow: true, scheduledAt: '2026-12-10T10:00:00Z' }).success
    ).toBe(false);
    expect(ApprovePostSchema.safeParse({ scheduledAt: 'not-iso' }).success).toBe(false);
  });

  it('RejectPostSchema accepts optional reason up to 500 chars and rejects > 500 chars', () => {
    expect(RejectPostSchema.safeParse({ reason: 'Fix typo' }).success).toBe(true);
    expect(RejectPostSchema.safeParse({}).success).toBe(true);
    expect(RejectPostSchema.safeParse({ reason: 'a'.repeat(500) }).success).toBe(true);
    expect(RejectPostSchema.safeParse({ reason: 'a'.repeat(501) }).success).toBe(false);
  });
});

describe('RestCreatePostSchema & RestUpdatePostSchema draft support', () => {
  it('allows RestCreatePostSchema drafts without targetAccountIds or scheduledAt', () => {
    expect(RestCreatePostSchema.safeParse({ caption: 'Draft via REST' }).success).toBe(true);
    expect(RestCreatePostSchema.safeParse({ caption: '', mediaAssetIds: [UUID] }).success).toBe(true);
    expect(RestCreatePostSchema.safeParse({ caption: '', mediaAssetIds: [] }).success).toBe(false);
  });

  it('requires targetAccountIds and caption when scheduledAt or publishNow is set on RestCreatePostSchema', () => {
    expect(
      RestCreatePostSchema.safeParse({
        caption: 'Scheduled post',
        scheduledAt: '2026-12-10T10:00:00Z',
        targetAccountIds: [],
      }).success
    ).toBe(false);
    expect(
      RestCreatePostSchema.safeParse({
        caption: 'Now post',
        publishNow: true,
        targetAccountIds: [],
      }).success
    ).toBe(false);
    expect(
      RestCreatePostSchema.safeParse({
        caption: '',
        scheduledAt: '2026-12-10T10:00:00Z',
        targetAccountIds: [UUID],
        mediaAssetIds: [UUID],
      }).success
    ).toBe(false);
    expect(
      RestCreatePostSchema.safeParse({
        caption: 'Valid scheduled',
        scheduledAt: '2026-12-10T10:00:00Z',
        targetAccountIds: [UUID],
      }).success
    ).toBe(true);
  });

  it('allows platformOptions, mediaAssetIds, targetAccountIds, and nullable scheduledAt on RestUpdatePostSchema', () => {
    expect(RestUpdatePostSchema.safeParse({}).success).toBe(false);
    expect(RestUpdatePostSchema.safeParse({ targetAccountIds: [] }).success).toBe(true);
    expect(RestUpdatePostSchema.safeParse({ mediaAssetIds: [UUID] }).success).toBe(true);
    expect(RestUpdatePostSchema.safeParse({ platformOptions: { threads: {} } }).success).toBe(true);
    expect(RestUpdatePostSchema.safeParse({ scheduledAt: null }).success).toBe(true);
  });
});

describe('publishing mode validation (D3-D8)', () => {
  it('validates Instagram/Facebook mode schemas', () => {
    expect(PlatformOptionsSchema.safeParse({ instagram: { mode: 'story' } }).success).toBe(true);
    expect(PlatformOptionsSchema.safeParse({ instagram: { mode: 'reel' } }).success).toBe(true);
    expect(PlatformOptionsSchema.safeParse({ facebook: { mode: 'story' } }).success).toBe(true);
    expect(PlatformOptionsSchema.safeParse({ facebook: { mode: 'reel' } }).success).toBe(true);
    expect(PlatformOptionsSchema.safeParse({ instagram: { mode: 'invalid' } }).success).toBe(false);
  });

  it('allows story caption to be empty but requires non-story captions', () => {
    expect(validatePlatformOptionsForPost('', ['instagram'], { instagram: { mode: 'story' } })).toBeNull();
    expect(validatePlatformOptionsForPost('', ['facebook'], { facebook: { mode: 'story' } })).toBeNull();
    expect(validatePlatformOptionsForPost('', ['instagram'], { instagram: { mode: 'feed' } })).toBe(MESSAGES_ID.CAPTION_REQUIRED);
  });

  it('enforces Instagram story/reel/feed media rules', () => {
    expect(validatePublishingModeMedia(['instagram'], { instagram: { mode: 'story' } }, ['image/jpeg'])).toBeNull();
    expect(validatePublishingModeMedia(['instagram'], { instagram: { mode: 'story' } }, ['image/jpeg', 'image/png'])).toBe(MESSAGES_ID.INSTAGRAM_STORY_MEDIA_INVALID);
    expect(validatePublishingModeMedia(['instagram'], { instagram: { mode: 'reel' } }, ['video/mp4'])).toBeNull();
    expect(validatePublishingModeMedia(['instagram'], { instagram: { mode: 'reel' } }, ['image/jpeg'])).toBe(MESSAGES_ID.PUBLISHING_MODE_INVALID);
    expect(validatePublishingModeMedia(['instagram'], { instagram: { mode: 'feed' } }, ['image/jpeg', 'video/mp4'])).toBe(MESSAGES_ID.PUBLISHING_MODE_INVALID);
  });

  it('enforces Facebook story/reel mode rules', () => {
    expect(validatePublishingModeMedia(['facebook'], { facebook: { mode: 'story' } }, ['image/jpeg'])).toBeNull();
    expect(validatePublishingModeMedia(['facebook'], { facebook: { mode: 'story' } }, ['image/jpeg', 'image/png'])).toBe(MESSAGES_ID.FACEBOOK_STORY_MEDIA_INVALID);
    expect(validatePublishingModeMedia(['facebook'], { facebook: { mode: 'reel' } }, ['video/mp4'])).toBeNull();
    expect(validatePublishingModeMedia(['facebook'], { facebook: { mode: 'reel' } }, ['image/jpeg'])).toBe(MESSAGES_ID.FACEBOOK_REEL_VIDEO_REQUIRED);
  });

  it('rejects mixed carousel media across platforms (D3)', () => {
    expect(mediaRequirementError(['instagram'], ['image/jpeg', 'video/mp4'])).toBe(MESSAGES_ID.MEDIA_TYPE_MISMATCH);
    expect(mediaRequirementError(['facebook'], ['image/jpeg', 'image/jpeg'])).toBeNull();
  });
});
