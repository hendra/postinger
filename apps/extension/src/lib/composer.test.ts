import { describe, expect, it } from 'bun:test';
import {
  getSchedulePresets,
  getTightestCaptionLimit,
  isPlatformSupportedInExtension,
  validateExtensionPost,
  validateInstagramImagePrecheck,
} from './composer';

describe('extension composer rules', () => {
  it('marks youtube and tiktok as unsupported in v1', () => {
    expect(isPlatformSupportedInExtension('facebook')).toBe(true);
    expect(isPlatformSupportedInExtension('threads')).toBe(true);
    expect(isPlatformSupportedInExtension('instagram')).toBe(true);
    expect(isPlatformSupportedInExtension('pinterest')).toBe(true);
    expect(isPlatformSupportedInExtension('youtube')).toBe(false);
    expect(isPlatformSupportedInExtension('tiktok')).toBe(false);
  });

  it('computes tightest caption limit across selected platforms', () => {
    expect(getTightestCaptionLimit(['facebook', 'threads'])).toBe(500);
    expect(getTightestCaptionLimit(['facebook'])).toBe(2200);
    expect(getTightestCaptionLimit(['facebook', 'instagram'])).toBe(2200);
    expect(getTightestCaptionLimit(['instagram', 'pinterest'])).toBe(500);
    expect(getTightestCaptionLimit([])).toBe(2200);
  });

  it('requires image for instagram and boardId+link for pinterest', () => {
    const igError = validateExtensionPost({
      caption: 'Hello world',
      platforms: ['instagram'],
      hasImage: false,
      pinterestBoardId: '',
      pinterestLink: '',
    });
    expect(igError).toContain('Instagram');

    const pinError = validateExtensionPost({
      caption: 'Cool pin',
      platforms: ['pinterest'],
      hasImage: true,
      pinterestBoardId: '',
      pinterestLink: 'https://example.com',
    });
    expect(pinError).toContain('board');
  });

  it('validates platforms, caption limits, pinterest link, and media requirements', () => {
    expect(
      validateExtensionPost({
        caption: 'Hello',
        platforms: [],
        hasImage: false,
      })
    ).toBeTruthy();

    expect(
      validateExtensionPost({
        caption: 'Hello',
        platforms: ['youtube'],
        hasImage: false,
      })
    ).toContain('youtube');

    expect(
      validateExtensionPost({
        caption: '   ',
        platforms: ['facebook'],
        hasImage: false,
      })
    ).toBeTruthy();

    // Cross-platform tightest limit: facebook + threads -> 500
    expect(
      validateExtensionPost({
        caption: 'a'.repeat(501),
        platforms: ['facebook', 'threads'],
        hasImage: false,
      })
    ).toBeTruthy();

    expect(
      validateExtensionPost({
        caption: 'a'.repeat(500),
        platforms: ['facebook', 'threads'],
        hasImage: false,
      })
    ).toBeNull();

    // Pinterest requires image and valid https:// link
    expect(
      validateExtensionPost({
        caption: 'Cool pin',
        platforms: ['pinterest'],
        hasImage: false,
        pinterestBoardId: 'board-1',
        pinterestLink: 'https://example.com',
      })
    ).toContain('Pinterest');

    expect(
      validateExtensionPost({
        caption: 'Cool pin',
        platforms: ['pinterest'],
        hasImage: true,
        pinterestBoardId: 'board-1',
        pinterestLink: '',
      })
    ).toContain('Pinterest');

    expect(
      validateExtensionPost({
        caption: 'Cool pin',
        platforms: ['pinterest'],
        hasImage: true,
        pinterestBoardId: 'board-1',
        pinterestLink: 'http://example.com',
      })
    ).toContain('https://');

    // Facebook-only posts are still capped at shared CreatePostSchema CAPTION_MAX_LENGTH (2200)
    expect(
      validateExtensionPost({
        caption: 'a'.repeat(2201),
        platforms: ['facebook'],
        hasImage: false,
      })
    ).toBeTruthy();

    expect(
      validateExtensionPost({
        caption: 'a'.repeat(2200),
        platforms: ['facebook'],
        hasImage: false,
      })
    ).toBeNull();

    // Valid multi-platform post
    expect(
      validateExtensionPost({
        caption: 'Valid cross-platform post',
        platforms: ['facebook', 'threads', 'instagram', 'pinterest'],
        hasImage: true,
        pinterestBoardId: 'board-1',
        pinterestLink: 'https://example.com/article',
      })
    ).toBeNull();
  });

  it('builds 1-hour and tomorrow-9am presets', () => {
    const base = new Date('2026-12-07T10:00:00.000Z');
    const presets = getSchedulePresets(base);
    expect(presets.length).toBeGreaterThanOrEqual(2);
    expect(new Date(presets[0]!.iso).getTime()).toBeGreaterThan(base.getTime());

    expect(new Date(presets[0]!.iso).getTime()).toBe(base.getTime() + 60 * 60 * 1000);

    const tomorrowExpected = new Date(base);
    tomorrowExpected.setDate(tomorrowExpected.getDate() + 1);
    tomorrowExpected.setHours(9, 0, 0, 0);
    expect(new Date(presets[1]!.iso).getTime()).toBe(tomorrowExpected.getTime());
    expect(presets[0]!.label.length).toBeGreaterThan(0);
    expect(presets[1]!.label.length).toBeGreaterThan(0);

    const defaultPresets = getSchedulePresets();
    expect(defaultPresets.length).toBeGreaterThanOrEqual(2);
  });

  it('pre-checks Instagram images for non-JPEG extensions and invalid aspect ratios', () => {
    expect(
      validateInstagramImagePrecheck(['instagram'], { url: 'https://cdn.test/photo.png' })
    ).toContain('JPEG');
    expect(
      validateInstagramImagePrecheck(['instagram'], { url: 'https://cdn.test/photo.webp?w=800' })
    ).toContain('JPEG');
    expect(
      validateInstagramImagePrecheck(['instagram'], { url: 'data:image/png;base64,AAA' })
    ).toContain('JPEG');
    expect(
      validateInstagramImagePrecheck(['facebook'], { url: 'https://cdn.test/photo.png' })
    ).toBeNull();

    expect(
      validateInstagramImagePrecheck(['instagram'], {
        url: 'https://cdn.test/photo.jpg',
        naturalWidth: 1000,
        naturalHeight: 2000,
      })
    ).toContain('4:5');
    expect(
      validateInstagramImagePrecheck(['instagram'], {
        url: 'https://cdn.test/photo.jpg',
        naturalWidth: 2000,
        naturalHeight: 1000,
      })
    ).toContain('1.91:1');
    expect(
      validateInstagramImagePrecheck(['instagram'], {
        url: 'https://cdn.test/photo.jpg',
        naturalWidth: 1080,
        naturalHeight: 1080,
      })
    ).toBeNull();
  });
});
