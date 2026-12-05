import { describe, expect, it } from 'vitest';
import { MESSAGES_ID } from '@postinger/shared';
import { validateComposerInput } from './composer-validation';

const future = '2099-12-05T10:30';

function base(overrides: Partial<Parameters<typeof validateComposerInput>[0]> = {}) {
  return {
    caption: 'Halo',
    platforms: ['facebook'] as any,
    selectedAccountCount: 1,
    publishNow: false,
    scheduledLocal: future,
    timezone: 'Asia/Jakarta',
    file: null,
    youtubeTitle: '',
    tiktokPrivacy: '',
    ...overrides,
  };
}

describe('validateComposerInput', () => {
  it('allows Facebook-only text post', () => {
    expect(validateComposerInput(base()).firstError).toBeNull();
  });

  it('blocks YouTube without media and identifies video requirement', () => {
    const r = validateComposerInput(base({ platforms: ['youtube'], file: null }));
    expect(r.errors.media).toBe(MESSAGES_ID.YOUTUBE_VIDEO_REQUIRED);
  });

  it('blocks YouTube image with explicit unsupported message', () => {
    const r = validateComposerInput(base({ platforms: ['youtube'], file: { type: 'image/jpeg', size: 100 } }));
    expect(r.errors.media).toBe(MESSAGES_ID.YOUTUBE_IMAGE_NOT_SUPPORTED);
  });

  it('allows YouTube video', () => {
    const r = validateComposerInput(base({ platforms: ['youtube'], file: { type: 'video/mp4', size: 100 }, youtubeTitle: 'Judul' }));
    expect(r.errors.media).toBeUndefined();
  });

  it('rejects TikTok image and accepts TikTok video', () => {
    expect(validateComposerInput(base({ platforms: ['tiktok'], file: { type: 'image/png', size: 100 }, tiktokPrivacy: 'SELF_ONLY' })).errors.media)
      .toBe(MESSAGES_ID.TIKTOK_VIDEO_REQUIRED);
    expect(validateComposerInput(base({ platforms: ['tiktok'], file: { type: 'video/mp4', size: 100 }, tiktokPrivacy: 'SELF_ONLY' })).errors.media)
      .toBeUndefined();
  });

  it('rejects mixed YouTube/TikTok with image before presign', () => {
    const r = validateComposerInput(base({ platforms: ['youtube', 'tiktok'], file: { type: 'image/png', size: 100 }, youtubeTitle: 'J', tiktokPrivacy: 'SELF_ONLY' }));
    expect(r.errors.media).toBe(MESSAGES_ID.YOUTUBE_IMAGE_NOT_SUPPORTED);
    expect(r.firstError).toBe(MESSAGES_ID.YOUTUBE_IMAGE_NOT_SUPPORTED);
  });

  it('rejects Instagram/TikTok mixed selection with image', () => {
    const r = validateComposerInput(base({ platforms: ['instagram', 'tiktok'], file: { type: 'image/jpeg', size: 100 }, tiktokPrivacy: 'SELF_ONLY' }));
    expect(r.errors.media).toBe(MESSAGES_ID.TIKTOK_VIDEO_REQUIRED);
  });

  it('rejects unsupported MIME type and oversize file', () => {
    expect(validateComposerInput(base({ file: { type: 'application/pdf', size: 100 } })).errors.media).toBe(MESSAGES_ID.UNSUPPORTED_MIME_TYPE);
    expect(validateComposerInput(base({ platforms: ['instagram'], file: { type: 'image/jpeg', size: 10 * 1024 * 1024 + 1 } })).errors.media)
      .toBe(MESSAGES_ID.FILE_TOO_LARGE_IMAGE);
  });

  it('does not block publish-now on schedule', () => {
    const r = validateComposerInput(base({ publishNow: true, scheduledLocal: '' }));
    expect(r.errors.schedule).toBeUndefined();
  });
});
