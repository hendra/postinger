import { describe, expect, it } from 'bun:test';
import { CAPTION_MAX_LENGTH, CAPTION_TOO_LONG_MESSAGE, MESSAGES_ID } from '@jadwaloka/shared';
import {
  SCHEDULE_LEAD_ERROR,
  buildPlatformOptionsPayload,
  canDirectPublishOrSchedule,
  extractPostPlatformOptions,
  resolveComposerEditTransition,
  validateComposerInput,
  validateDraftInput,
  type ComposerValidationInput,
} from './composer-validation';

const MIN = '2026-12-05T10:05';

function input(overrides: Partial<ComposerValidationInput> = {}): ComposerValidationInput {
  return {
    caption: 'Halo kreator Indonesia!',
    platforms: ['facebook'],
    selectedAccountCount: 1,
    publishNow: false,
    scheduledLocal: '2026-12-05T10:30',
    minLocal: MIN,
    timezone: 'Asia/Jakarta',
    file: null,
    youtubeTitle: '',
    tiktokPrivacy: '',
    ...overrides,
  };
}

describe('composer caption validation', () => {
  it('rejects an empty or whitespace-only caption', () => {
    expect(validateComposerInput(input({ caption: '' })).errors.caption).toBe(
      MESSAGES_ID.CAPTION_REQUIRED
    );
    expect(validateComposerInput(input({ caption: '   ' })).errors.caption).toBe(
      MESSAGES_ID.CAPTION_REQUIRED
    );
  });

  it('accepts the maximum length and rejects one character more', () => {
    expect(
      validateComposerInput(input({ caption: 'a'.repeat(CAPTION_MAX_LENGTH) })).errors.caption
    ).toBeUndefined();
    expect(
      validateComposerInput(input({ caption: 'a'.repeat(CAPTION_MAX_LENGTH + 1) })).errors.caption
    ).toBe(CAPTION_TOO_LONG_MESSAGE);
  });

  it('blocks submission with the first caption error', () => {
    const result = validateComposerInput(input({ caption: '' }));
    expect(result.firstError).toBe(MESSAGES_ID.CAPTION_REQUIRED);
  });
});

describe('composer destination and schedule validation', () => {
  it('requires at least one destination account', () => {
    expect(validateComposerInput(input({ selectedAccountCount: 0 })).errors.accounts).toBe(
      'Pilih minimal satu akun tujuan.'
    );
  });

  it('requires a schedule time when not publishing now', () => {
    expect(validateComposerInput(input({ scheduledLocal: '' })).errors.schedule).toBe(
      'Waktu jadwal wajib diisi.'
    );
  });

  it('enforces the now + 5 minutes minimum shown by the control', () => {
    expect(
      validateComposerInput(input({ scheduledLocal: '2026-12-05T10:04' })).errors.schedule
    ).toBe(SCHEDULE_LEAD_ERROR);
    expect(
      validateComposerInput(input({ scheduledLocal: MIN })).errors.schedule
    ).toBeUndefined();
  });

  it('skips schedule validation for immediate publishing', () => {
    expect(
      validateComposerInput(input({ publishNow: true, scheduledLocal: '' })).errors.schedule
    ).toBeUndefined();
  });
});

describe('composer media validation', () => {
  it('allows text-only Facebook posts', () => {
    expect(validateComposerInput(input({ platforms: ['facebook'], file: null })).errors.media).toBeUndefined();
  });

  it('requires media for Instagram', () => {
    expect(
      validateComposerInput(input({ platforms: ['instagram'], file: null })).errors.media
    ).toBe(MESSAGES_ID.INSTAGRAM_MEDIA_REQUIRED);
  });

  it('rejects YouTube image with an explicit unsupported message and accepts video', () => {
    expect(
      validateComposerInput(input({ platforms: ['youtube'], file: { type: 'image/jpeg', size: 1024 } }))
        .errors.media
    ).toBe(MESSAGES_ID.YOUTUBE_IMAGE_NOT_SUPPORTED);
    expect(
      validateComposerInput(
        input({ platforms: ['youtube'], file: { type: 'video/mp4', size: 1024 }, youtubeTitle: 'Judul' })
      ).errors.media
    ).toBeUndefined();
  });

  it('rejects TikTok image and accepts TikTok video', () => {
    expect(
      validateComposerInput(
        input({ platforms: ['tiktok'], file: { type: 'image/png', size: 1024 }, tiktokPrivacy: 'SELF_ONLY' })
      ).errors.media
    ).toBe(MESSAGES_ID.TIKTOK_VIDEO_REQUIRED);
    expect(
      validateComposerInput(
        input({ platforms: ['tiktok'], file: { type: 'video/mp4', size: 1024 }, tiktokPrivacy: 'SELF_ONLY' })
      ).errors.media
    ).toBeUndefined();
  });

  it('rejects mixed YouTube/TikTok and Instagram/TikTok image selections before presign', () => {
    expect(
      validateComposerInput(
        input({
          platforms: ['youtube', 'tiktok'],
          file: { type: 'image/png', size: 1024 },
          youtubeTitle: 'Judul',
          tiktokPrivacy: 'SELF_ONLY',
        })
      ).errors.media
    ).toBe(MESSAGES_ID.YOUTUBE_IMAGE_NOT_SUPPORTED);
    expect(
      validateComposerInput(
        input({
          platforms: ['instagram', 'tiktok'],
          file: { type: 'image/jpeg', size: 1024 },
          tiktokPrivacy: 'SELF_ONLY',
        })
      ).errors.media
    ).toBe(MESSAGES_ID.TIKTOK_VIDEO_REQUIRED);
  });

  it('rejects unsupported types and oversized files before upload', () => {
    expect(
      validateComposerInput(input({ platforms: ['facebook'], file: { type: 'application/pdf', size: 10 } }))
        .errors.media
    ).toBe(MESSAGES_ID.UNSUPPORTED_MIME_TYPE);
    expect(
      validateComposerInput(input({ platforms: ['instagram'], file: { type: 'image/png', size: 10 * 1024 * 1024 + 1 } }))
        .errors.media
    ).toBe(MESSAGES_ID.FILE_TOO_LARGE_IMAGE);
    expect(
      validateComposerInput(input({ platforms: ['youtube'], file: { type: 'video/mp4', size: 50 * 1024 * 1024 + 1 } }))
        .errors.media
    ).toBe(MESSAGES_ID.FILE_TOO_LARGE_VIDEO);
  });
});

describe('composer platform option validation', () => {
  it('requires a YouTube title', () => {
    expect(
      validateComposerInput(
        input({ platforms: ['youtube'], file: { type: 'video/mp4', size: 1024 }, youtubeTitle: '  ' })
      ).errors.youtubeTitle
    ).toBe(MESSAGES_ID.YOUTUBE_TITLE_INVALID);
    expect(
      validateComposerInput(
        input({ platforms: ['youtube'], file: { type: 'video/mp4', size: 1024 }, youtubeTitle: 'Judul' })
      ).errors.youtubeTitle
    ).toBeUndefined();
  });

  it('requires a TikTok privacy level', () => {
    expect(
      validateComposerInput(input({ platforms: ['tiktok'], file: { type: 'video/mp4', size: 1024 } }))
        .errors.tiktokPrivacy
    ).toBe(MESSAGES_ID.TIKTOK_PRIVACY_REQUIRED);
    expect(
      validateComposerInput(
        input({
          platforms: ['tiktok'],
          file: { type: 'video/mp4', size: 1024 },
          tiktokPrivacy: 'SELF_ONLY',
        })
      ).errors.tiktokPrivacy
    ).toBeUndefined();
  });

  it('requires Pinterest board and https link', () => {
    const base = input({ platforms: ['pinterest'], file: { type: 'image/png', size: 1024 } });
    expect(validateComposerInput(base).errors.pinterestBoard).toBe(MESSAGES_ID.PINTEREST_BOARD_REQUIRED);
    expect(validateComposerInput({ ...base, pinterestBoardId: 'board-1' }).errors.pinterestLink).toBe(MESSAGES_ID.PINTEREST_LINK_REQUIRED);
    expect(validateComposerInput({ ...base, pinterestBoardId: 'board-1', pinterestLink: 'http://x.com' }).errors.pinterestLink).toBe(MESSAGES_ID.PINTEREST_LINK_INVALID);
    expect(validateComposerInput({ ...base, pinterestBoardId: 'board-1', pinterestLink: 'https://jadwaloka.id' }).errors.pinterestLink).toBeUndefined();
  });

  it('allows Threads text post without extra options', () => {
    const r = validateComposerInput(input({ platforms: ['threads'], file: null }));
    expect(r.errors.media).toBeUndefined();
    expect(r.errors.youtubeTitle).toBeUndefined();
    expect(r.errors.tiktokPrivacy).toBeUndefined();
  });
});

describe('composer per-platform rules (TASK-PLATFORM-RULES)', () => {
  it('validates per-platform caption overrides', () => {
    const long = input({ caption: 'a'.repeat(600), platforms: ['threads'], file: null });
    const bad = validateComposerInput({ ...long, platformCaptions: {} });
    expect(bad.errors.caption ?? bad.errors.threads).toBeTruthy();
    const ok = validateComposerInput({ ...long, platformCaptions: { threads: 'ok' } });
    expect(ok.errors.caption).toBeUndefined();
    expect(ok.errors.threads).toBeUndefined();
  });

  it('validates instagram aspect ratio from media metadata', () => {
    const r = validateComposerInput(input({
      platforms: ['instagram'],
      file: { type: 'image/jpeg', size: 1000 },
      mediaMetadata: { width: 1000, height: 2000 },
    }));
    expect(r.errors.media).toBe(MESSAGES_ID.INSTAGRAM_ASPECT_RATIO_INVALID);
  });

  it('requires tiktok music consent and blocks branded content on SELF_ONLY', () => {
    const r = validateComposerInput(input({
      platforms: ['tiktok'],
      file: { type: 'video/mp4', size: 1000 },
      tiktokPrivacy: 'SELF_ONLY',
      tiktokCommercialContent: 'branded_content',
      tiktokMusicConsent: false,
    }));
    expect(r.errors.tiktokMusicConsent).toBe(MESSAGES_ID.TIKTOK_MUSIC_CONSENT_REQUIRED);
    expect(r.errors.tiktokPrivacy).toBe(MESSAGES_ID.TIKTOK_BRANDED_SELF_ONLY_CONFLICT);
  });

  it('enforces tiktok creator max video duration', () => {
    const r = validateComposerInput(input({
      platforms: ['tiktok'],
      file: { type: 'video/mp4', size: 1000 },
      tiktokPrivacy: 'PUBLIC_TO_EVERYONE',
      tiktokMusicConsent: true,
      tiktokCommercialContent: 'none',
      mediaMetadata: { width: 720, height: 1280, durationSeconds: 120 },
      tiktokCreatorInfo: { maxVideoPostDurationSec: 60 },
    }));
    expect(r.errors.media).toBe(MESSAGES_ID.TIKTOK_VIDEO_DURATION_INVALID);
  });
});

describe('draft & approval composer helpers', () => {
  it('allows empty schedule when requireSchedule is false (submit for approval) but validates non-empty dates', () => {
    const okEmpty = validateComposerInput(
      input({ scheduledLocal: '', requireSchedule: false })
    );
    expect(okEmpty.errors.schedule).toBeUndefined();
    expect(okEmpty.firstError).toBeNull();

    const badPast = validateComposerInput(
      input({ scheduledLocal: '2026-12-05T10:04', requireSchedule: false })
    );
    expect(badPast.errors.schedule).toBe(SCHEDULE_LEAD_ERROR);
  });

  it('validates rough drafts allowing caption-only or media-only without accounts/schedule', () => {
    expect(validateDraftInput({ caption: '', mediaCount: 0 })).toBe(MESSAGES_ID.DRAFT_EMPTY);
    expect(validateDraftInput({ caption: '   ', mediaCount: 0 })).toBe(MESSAGES_ID.DRAFT_EMPTY);
    expect(validateDraftInput({ caption: 'Ide konten baru', mediaCount: 0 })).toBeNull();
    expect(validateDraftInput({ caption: '', mediaCount: 1 })).toBeNull();
    expect(
      validateDraftInput({ caption: 'a'.repeat(CAPTION_MAX_LENGTH + 1), mediaCount: 0 })
    ).toBe(CAPTION_TOO_LONG_MESSAGE);
    expect(
      validateDraftInput({ caption: 'Ide', mediaCount: 0, scheduledLocal: 'invalid-date' })
    ).toBe('Format waktu jadwal tidak valid.');
  });

  it('checks direct publish/schedule capability by workspace role', () => {
    expect(canDirectPublishOrSchedule('owner')).toBe(true);
    expect(canDirectPublishOrSchedule('admin')).toBe(true);
    expect(canDirectPublishOrSchedule('member')).toBe(false);
    expect(canDirectPublishOrSchedule(undefined)).toBe(false);
  });

  it('omits incomplete required platform options in non-strict draft mode and keeps them when valid', () => {
    const baseState = {
      platforms: ['youtube', 'tiktok', 'pinterest', 'facebook'] as const,
      platformCaptions: {},
      ytTitle: '',
      ytDesc: '',
      ytPrivacy: 'private' as const,
      ytMadeForKids: false,
      ytTags: '',
      ttPrivacy: '',
      ttComment: false,
      ttDuet: false,
      ttStitch: false,
      ttCommercial: 'none' as const,
      ttMusicConsent: false,
      threadsReplyControl: 'everyone' as const,
      threadsTopicTag: '',
      threadsAltText: '',
      pinterestBoardId: '',
      pinterestLink: '',
      pinterestTitle: '',
      pinterestAltText: '',
      instagramAltText: '',
    };

    const rough = buildPlatformOptionsPayload(baseState, { strict: false });
    expect(rough).toEqual({});

    const complete = buildPlatformOptionsPayload(
      {
        ...baseState,
        ytTitle: 'Judul Video',
        ttPrivacy: 'PUBLIC_TO_EVERYONE',
        ttMusicConsent: true,
        pinterestBoardId: 'board-1',
        pinterestLink: 'https://jadwaloka.id',
        platformCaptions: { facebook: 'Halo FB' },
      },
      { strict: false }
    );
    expect(complete.youtube).toMatchObject({ title: 'Judul Video' });
    expect(complete.tiktok).toMatchObject({ privacyLevel: 'PUBLIC_TO_EVERYONE', musicConsent: true });
    expect(complete.pinterest).toMatchObject({ boardId: 'board-1', link: 'https://jadwaloka.id' });
    expect(complete.facebook).toEqual({ mode: 'post', captionOverride: 'Halo FB' });
  });

  it('merges post-level platform_options and target-level platform_options when hydrating edit state', () => {
    const merged = extractPostPlatformOptions({
      platform_options: { youtube: { title: 'Dari Post' } },
      post_targets: [
        {
          id: 't1',
          post_id: 'p1',
          social_account_id: 'a1',
          platform: 'youtube',
          status: 'pending',
          attempts: 0,
          next_retry_at: null,
          external_post_id: null,
          last_error: null,
          published_at: null,
          platform_options: { privacyStatus: 'unlisted' },
        },
      ],
    });
    expect(merged.youtube).toEqual({ title: 'Dari Post', privacyStatus: 'unlisted' });
  });

  it('skips client MIME/size failure for unhydrated attached media on YouTube and TikTok posts', () => {
    const ytRes = validateComposerInput(
      input({
        platforms: ['youtube'],
        youtubeTitle: 'Video YouTube Tersimpan',
        mediaItems: [{ contentType: '', sizeBytes: 0, unhydrated: true }],
      })
    );
    expect(ytRes.errors.media).toBeUndefined();
    expect(ytRes.firstError).toBeNull();

    const ttRes = validateComposerInput(
      input({
        platforms: ['tiktok'],
        tiktokPrivacy: 'PUBLIC_TO_EVERYONE',
        tiktokMusicConsent: true,
        mediaItems: [{ contentType: '', sizeBytes: 0, unhydrated: true }],
      })
    );
    expect(ttRes.errors.media).toBeUndefined();
    expect(ttRes.firstError).toBeNull();

    // Still catches carousel incompatibility and hydrated invalid files alongside unhydrated assets
    const ytCarousel = validateComposerInput(
      input({
        platforms: ['youtube'],
        youtubeTitle: 'Video',
        mediaItems: [
          { contentType: '', sizeBytes: 0, unhydrated: true },
          { contentType: 'video/mp4', sizeBytes: 1024 },
        ],
      })
    );
    expect(ytCarousel.errors.media).toBe(MESSAGES_ID.CAROUSEL_PLATFORM_NOT_SUPPORTED);

    const igBadNewFile = validateComposerInput(
      input({
        platforms: ['instagram'],
        mediaItems: [
          { contentType: '', sizeBytes: 0, unhydrated: true },
          { contentType: 'application/pdf', sizeBytes: 1024 },
        ],
      })
    );
    expect(igBadNewFile.errors.media).toBe(MESSAGES_ID.UNSUPPORTED_MIME_TYPE);
  });

  it('resets composer form state when edit query param changes or clears', () => {
    expect(resolveComposerEditTransition(null, null)).toEqual({
      shouldReset: false,
      shouldFetch: false,
    });
    expect(resolveComposerEditTransition('post-1', 'post-1')).toEqual({
      shouldReset: false,
      shouldFetch: true,
    });
    expect(resolveComposerEditTransition('post-1', null)).toEqual({
      shouldReset: true,
      shouldFetch: false,
    });
    expect(resolveComposerEditTransition('post-1', 'post-2')).toEqual({
      shouldReset: true,
      shouldFetch: true,
    });
    expect(resolveComposerEditTransition(null, 'post-1')).toEqual({
      shouldReset: true,
      shouldFetch: true,
    });
  });

  it('includes cleared platform option objects when includeEmptyOptional is true on edit', () => {
    const edited = buildPlatformOptionsPayload(
      {
        platforms: ['youtube', 'pinterest', 'threads', 'instagram', 'facebook'],
        platformCaptions: {},
        ytTitle: 'My Video',
        ytDesc: 'Desc',
        ytPrivacy: 'private',
        ytMadeForKids: false,
        ytTags: '',
        ttPrivacy: '',
        ttComment: false,
        ttDuet: false,
        ttStitch: false,
        ttCommercial: 'none',
        ttMusicConsent: false,
        threadsReplyControl: 'everyone',
        threadsTopicTag: '',
        threadsAltText: '',
        pinterestBoardId: 'board-1',
        pinterestLink: 'https://example.com',
        pinterestTitle: '',
        pinterestAltText: '',
        instagramAltText: '',
      },
      { strict: false, includeEmptyOptional: true }
    );

    expect(edited.threads).toEqual({ replyControl: 'everyone' });
    expect(edited.instagram).toEqual({ mode: 'feed' });
    expect(edited.facebook).toEqual({ mode: 'post' });
    expect(edited.youtube).toEqual({
      title: 'My Video',
      description: 'Desc',
      privacyStatus: 'private',
      selfDeclaredMadeForKids: false,
    });
    expect(edited.pinterest).toEqual({
      boardId: 'board-1',
      link: 'https://example.com',
    });
  });
});
