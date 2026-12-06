import { describe, expect, it } from 'bun:test';
import { MESSAGES_ID } from './constants';
import {
  countHashtags,
  resolvePlatformCaption,
  validatePlatformCaption,
  validateMediaMetadata,
} from './platform-rules';

describe('resolvePlatformCaption', () => {
  it('uses trimmed captionOverride when present and falls back to base caption', () => {
    expect(resolvePlatformCaption('base', { captionOverride: '  short  ' })).toBe('short');
    expect(resolvePlatformCaption('base', { captionOverride: '   ' })).toBe('base');
    expect(resolvePlatformCaption('base', {})).toBe('base');
    expect(resolvePlatformCaption('base', undefined)).toBe('base');
  });
});

describe('validatePlatformCaption', () => {
  it('enforces Threads 500-char limit', () => {
    expect(validatePlatformCaption('threads', 'a'.repeat(501))).toBe(MESSAGES_ID.THREADS_CAPTION_TOO_LONG);
    expect(validatePlatformCaption('threads', 'a'.repeat(500))).toBeNull();
  });

  it('enforces Pinterest 500-char limit', () => {
    expect(validatePlatformCaption('pinterest', 'a'.repeat(501))).toBe(MESSAGES_ID.PINTEREST_DESCRIPTION_TOO_LONG);
    expect(validatePlatformCaption('pinterest', 'a'.repeat(500))).toBeNull();
  });

  it('enforces Instagram hashtag limit', () => {
    const tags = Array.from({ length: 31 }, (_, i) => `#tag${i}`).join(' ');
    expect(validatePlatformCaption('instagram', tags)).toBe(MESSAGES_ID.INSTAGRAM_HASHTAG_LIMIT);
    const okTags = Array.from({ length: 30 }, (_, i) => `#tag${i}`).join(' ');
    expect(validatePlatformCaption('instagram', okTags)).toBeNull();
  });

  it('counts punctuation-separated Instagram hashtags and still accepts 30 valid tags', () => {
    const thirtyOneCommaSeparated = Array.from({ length: 31 }, (_, i) => `#tag${i}`).join(',');
    expect(countHashtags(thirtyOneCommaSeparated)).toBe(31);
    expect(validatePlatformCaption('instagram', thirtyOneCommaSeparated)).toBe(MESSAGES_ID.INSTAGRAM_HASHTAG_LIMIT);

    const thirtyCommaSeparated = Array.from({ length: 30 }, (_, i) => `#tag${i}`).join(',');
    expect(countHashtags(thirtyCommaSeparated)).toBe(30);
    expect(validatePlatformCaption('instagram', thirtyCommaSeparated)).toBeNull();
  });
});

describe('validateMediaMetadata', () => {
  it('rejects Instagram non-JPEG image', () => {
    expect(validateMediaMetadata(['instagram'], { contentType: 'image/png', sizeBytes: 1000, width: 1080, height: 1080 })).toBe(MESSAGES_ID.INSTAGRAM_IMAGE_JPEG_ONLY);
  });

  it('rejects Instagram image over 8 MB', () => {
    expect(validateMediaMetadata(['instagram'], { contentType: 'image/jpeg', sizeBytes: 9 * 1024 * 1024, width: 1080, height: 1080 })).toBe(MESSAGES_ID.INSTAGRAM_IMAGE_TOO_LARGE);
  });

  it('rejects Instagram image with invalid aspect ratio', () => {
    expect(validateMediaMetadata(['instagram'], { contentType: 'image/jpeg', sizeBytes: 1000, width: 1000, height: 2000 })).toBe(MESSAGES_ID.INSTAGRAM_ASPECT_RATIO_INVALID);
  });

  it('rejects TikTok video below minimum resolution', () => {
    expect(validateMediaMetadata(['tiktok'], { contentType: 'video/mp4', sizeBytes: 1000, width: 320, height: 640, durationSeconds: 10 })).toBe(MESSAGES_ID.TIKTOK_RESOLUTION_TOO_LOW);
  });

  it('rejects Threads video longer than 5 minutes', () => {
    expect(validateMediaMetadata(['threads'], { contentType: 'video/mp4', sizeBytes: 1000, width: 720, height: 1280, durationSeconds: 301 })).toBe(MESSAGES_ID.THREADS_VIDEO_TOO_LONG);
  });

  it('rejects Pinterest video shorter than 4 seconds', () => {
    expect(validateMediaMetadata(['pinterest'], { contentType: 'video/mp4', sizeBytes: 1000, width: 720, height: 1280, durationSeconds: 3 })).toBe(MESSAGES_ID.PINTEREST_VIDEO_DURATION_INVALID);
  });
});
