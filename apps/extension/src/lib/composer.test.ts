import { describe, expect, it } from 'bun:test';
import {
  buildExtensionPlatformOptions,
  canApproveOrRejectExtensionPost,
  canDeleteOrCancelExtensionPost,
  canDirectScheduleOrPublish,
  canEditExtensionPost,
  canSubmitExtensionPost,
  canToggleExtensionAccount,
  canWithdrawExtensionPost,
  formatScheduleLabel,
  getSchedulePresets,
  getTightestCaptionLimit,
  isPlatformSupportedInExtension,
  resolveApprovalScheduleDefault,
  toggleExtensionAccountSelection,
  validateExtensionDraft,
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
    expect(
      validateInstagramImagePrecheck(['instagram'], {
        url: 'https://cdn.test/signed-asset',
        contentType: 'image/jpeg',
      })
    ).toBeNull();
    expect(
      validateInstagramImagePrecheck(['instagram'], {
        url: 'https://cdn.test/signed-asset',
        contentType: 'image/png',
      })
    ).toContain('JPEG');
  });

  it('validates rough drafts without requiring accounts or schedule', () => {
    expect(validateExtensionDraft({ caption: '   ', hasImage: false })).toBeTruthy();
    expect(validateExtensionDraft({ caption: 'Rough idea', hasImage: false })).toBeNull();
    expect(validateExtensionDraft({ caption: '', hasImage: true })).toBeNull();
    expect(validateExtensionDraft({ caption: 'a'.repeat(2201), hasImage: false })).toBeTruthy();
    expect(validateExtensionDraft({ caption: 'a'.repeat(2200), hasImage: false })).toBeNull();
  });

  it('omits incomplete pinterest options in draft mode and includes them when valid or strict', () => {
    expect(
      buildExtensionPlatformOptions({
        platforms: ['pinterest'],
        pinterestBoardId: '',
        pinterestLink: 'https://example.com',
        strict: false,
      })
    ).toEqual({});

    expect(
      buildExtensionPlatformOptions({
        platforms: ['pinterest'],
        pinterestBoardId: 'board-1',
        pinterestLink: 'http://example.com',
        strict: false,
      })
    ).toEqual({});

    expect(
      buildExtensionPlatformOptions({
        platforms: ['pinterest'],
        pinterestBoardId: 'board-1',
        pinterestLink: 'https://example.com/pin',
        strict: false,
      })
    ).toEqual({
      pinterest: { boardId: 'board-1', link: 'https://example.com/pin' },
    });

    expect(
      buildExtensionPlatformOptions({
        platforms: ['pinterest'],
        pinterestBoardId: '',
        pinterestLink: '',
        strict: true,
      })
    ).toEqual({
      pinterest: { boardId: '', link: '' },
    });
  });

  it('enforces role-aware composer and queue action permissions', () => {
    expect(canDirectScheduleOrPublish('owner')).toBe(true);
    expect(canDirectScheduleOrPublish('admin')).toBe(true);
    expect(canDirectScheduleOrPublish('member')).toBe(false);
    expect(canDirectScheduleOrPublish(null)).toBe(false);

    const ownDraft = { status: 'draft', user_id: 'member-1' };
    const otherDraft = { status: 'draft', user_id: 'member-2' };
    const ownPending = { status: 'pending_approval', user_id: 'member-1' };
    const otherPending = { status: 'pending_approval', user_id: 'member-2' };
    const scheduledPost = { status: 'scheduled', user_id: 'member-1' };

    // Member permissions
    expect(canEditExtensionPost(ownDraft, 'member', 'member-1')).toBe(true);
    expect(canEditExtensionPost(otherDraft, 'member', 'member-1')).toBe(false);
    expect(canSubmitExtensionPost(ownDraft, 'member', 'member-1')).toBe(true);
    expect(canSubmitExtensionPost(otherDraft, 'member', 'member-1')).toBe(false);
    expect(canEditExtensionPost(ownPending, 'member', 'member-1')).toBe(false);
    expect(canWithdrawExtensionPost(ownPending, 'member', 'member-1')).toBe(true);
    expect(canWithdrawExtensionPost(otherPending, 'member', 'member-1')).toBe(false);
    expect(canApproveOrRejectExtensionPost(ownPending, 'member')).toBe(false);
    expect(canDeleteOrCancelExtensionPost(ownDraft, 'member', 'member-1')).toBe(true);
    expect(canDeleteOrCancelExtensionPost(otherDraft, 'member', 'member-1')).toBe(false);
    expect(canDeleteOrCancelExtensionPost(scheduledPost, 'member', 'member-1')).toBe(false);
    expect(canEditExtensionPost(scheduledPost, 'member', 'member-1')).toBe(false);

    // Owner/Admin permissions
    expect(canEditExtensionPost(otherDraft, 'admin', 'admin-1')).toBe(true);
    expect(canEditExtensionPost(otherPending, 'admin', 'admin-1')).toBe(true);
    expect(canEditExtensionPost(scheduledPost, 'owner', 'owner-1')).toBe(true);
    expect(canApproveOrRejectExtensionPost(otherPending, 'admin')).toBe(true);
    expect(canApproveOrRejectExtensionPost(otherPending, 'owner')).toBe(true);
    expect(canDeleteOrCancelExtensionPost(scheduledPost, 'admin', 'admin-1')).toBe(true);
  });

  it('formats nullable schedules and resolves approval schedule defaults', () => {
    expect(formatScheduleLabel(null)).toBe('Unscheduled');
    expect(formatScheduleLabel(undefined)).toBe('Unscheduled');
    expect(formatScheduleLabel('2026-12-08T09:00:00.000Z')).not.toBe('Unscheduled');

    const now = new Date('2026-12-07T10:00:00.000Z');
    const fromNull = resolveApprovalScheduleDefault(null, now);
    expect(fromNull.mode).toBe('in_1_hour');
    expect(fromNull.iso).toBe('2026-12-07T11:00:00.000Z');

    const fromPast = resolveApprovalScheduleDefault('2026-12-07T09:00:00.000Z', now);
    expect(fromPast.mode).toBe('in_1_hour');
    expect(fromPast.iso).toBe('2026-12-07T11:00:00.000Z');

    const fromFuture = resolveApprovalScheduleDefault('2026-12-08T09:00:00.000Z', now);
    expect(fromFuture.mode).toBe('custom');
    expect(fromFuture.iso).toBe('2026-12-08T09:00:00.000Z');
    expect(fromFuture.localValue.length).toBeGreaterThan(0);
  });

  it('allows video/* drafts for Instagram while still rejecting non-JPEG image/*', () => {
    expect(
      validateInstagramImagePrecheck(['instagram'], { url: null, contentType: 'video/mp4' })
    ).toBeNull();
    expect(
      validateInstagramImagePrecheck(['instagram'], { url: null, contentType: 'image/jpeg' })
    ).toBeNull();
    expect(
      validateInstagramImagePrecheck(['instagram'], { url: null, contentType: 'image/png' })
    ).toBeTruthy();
  });

  it('allows deselecting already-selected unsupported accounts but blocks selecting new unsupported ones', () => {
    expect(canToggleExtensionAccount('youtube', true)).toBe(true);
    expect(canToggleExtensionAccount('youtube', false)).toBe(false);
    expect(canToggleExtensionAccount('facebook', false)).toBe(true);

    // Deselecting an existing unsupported YouTube account works
    expect(toggleExtensionAccountSelection(['acc-yt', 'acc-fb'], 'acc-yt', 'youtube')).toEqual([
      'acc-fb',
    ]);
    // Selecting an unselected unsupported TikTok account is a no-op
    expect(toggleExtensionAccountSelection(['acc-fb'], 'acc-tt', 'tiktok')).toEqual(['acc-fb']);
    // Selecting a supported Threads account adds it
    expect(toggleExtensionAccountSelection(['acc-fb'], 'acc-th', 'threads')).toEqual([
      'acc-fb',
      'acc-th',
    ]);
  });
});
