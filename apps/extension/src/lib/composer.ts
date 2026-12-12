import {
  CAPTION_MAX_LENGTH,
  CAPTION_TOO_LONG_MESSAGE,
  MESSAGES_ID,
  PLATFORM_RULES,
  validateCaption,
  validatePlatformCaption,
  type Phase1Platform,
  type PlatformOptions,
} from '@jadwaloka/shared';
import type { ScheduledPostItem, WorkspaceRole } from './api-client';

const SUPPORTED_EXTENSION_PLATFORMS: ReadonlySet<Phase1Platform> = new Set([
  'facebook',
  'threads',
  'instagram',
  'pinterest',
]);

export interface ExtensionPostValidationInput {
  caption: string;
  platforms: readonly Phase1Platform[];
  hasImage: boolean;
  pinterestBoardId?: string;
  pinterestLink?: string;
}

export interface SchedulePreset {
  id: 'in_1_hour' | 'tomorrow_9am';
  label: string;
  iso: string;
}

/**
 * Returns true if the given platform can be targeted from the v1 browser extension.
 * Video-only platforms (youtube, tiktok) are excluded in v1.
 */
export function isPlatformSupportedInExtension(platform: Phase1Platform): boolean {
  return SUPPORTED_EXTENSION_PLATFORMS.has(platform);
}

/**
 * Allows toggling any supported platform account, and deselecting an already-selected
 * unsupported platform account (for example from a web-created draft).
 */
export function canToggleExtensionAccount(
  platform: Phase1Platform,
  isCurrentlySelected: boolean
): boolean {
  return isCurrentlySelected || isPlatformSupportedInExtension(platform);
}

export function toggleExtensionAccountSelection(
  selectedAccountIds: readonly string[],
  accountId: string,
  platform: Phase1Platform
): string[] {
  if (selectedAccountIds.includes(accountId)) {
    return selectedAccountIds.filter((id) => id !== accountId);
  }
  if (!isPlatformSupportedInExtension(platform)) {
    return [...selectedAccountIds];
  }
  return [...selectedAccountIds, accountId];
}

/**
 * Computes the tightest caption character limit across all selected platforms.
 */
export function getTightestCaptionLimit(platforms: readonly Phase1Platform[]): number {
  if (platforms.length === 0) {
    return CAPTION_MAX_LENGTH;
  }

  let tightest = CAPTION_MAX_LENGTH;
  for (const platform of platforms) {
    const limit = PLATFORM_RULES[platform].captionMaxLength;
    if (limit < tightest) {
      tightest = limit;
    }
  }

  return tightest;
}

/**
 * Validates extension composer inputs against cross-platform rules before API submission.
 * Returns the first human-readable validation error, or null when valid.
 */
export function validateExtensionPost(input: ExtensionPostValidationInput): string | null {
  if (input.platforms.length === 0) {
    return MESSAGES_ID.TARGET_ACCOUNTS_REQUIRED;
  }

  for (const platform of input.platforms) {
    if (!isPlatformSupportedInExtension(platform)) {
      return `Platform ${platform} belum didukung di ekstensi browser.`;
    }
  }

  const captionLimitError = validateCaption(input.caption);
  if (captionLimitError) {
    return captionLimitError;
  }

  for (const platform of input.platforms) {
    const captionError = validatePlatformCaption(platform, input.caption);
    if (captionError) {
      return captionError;
    }
  }

  if (input.platforms.includes('instagram') && !input.hasImage) {
    return MESSAGES_ID.INSTAGRAM_MEDIA_REQUIRED;
  }

  if (input.platforms.includes('pinterest')) {
    if (!input.hasImage) {
      return MESSAGES_ID.PINTEREST_MEDIA_REQUIRED;
    }

    if (!(input.pinterestBoardId ?? '').trim()) {
      return MESSAGES_ID.PINTEREST_BOARD_REQUIRED;
    }

    const link = (input.pinterestLink ?? '').trim();
    if (!link) {
      return MESSAGES_ID.PINTEREST_LINK_REQUIRED;
    }

    try {
      const parsed = new URL(link);
      if (parsed.protocol !== 'https:') {
        return MESSAGES_ID.PINTEREST_LINK_INVALID;
      }
    } catch {
      return MESSAGES_ID.PINTEREST_LINK_INVALID;
    }
  }

  return null;
}

const NON_JPEG_IMAGE_EXTENSIONS = /\.(png|webp|gif|bmp|svg|avif|tiff?)(\?.*|#.*)?$/i;
const NON_JPEG_DATA_URL = /^data:image\/(?!jpe?g\b)[a-z0-9+.-]+;/i;
const INSTAGRAM_MIN_ASPECT_RATIO = 0.8;
const INSTAGRAM_MAX_ASPECT_RATIO = 1.91;

export interface ImagePrecheckInput {
  url: string | null;
  contentType?: string | null;
  naturalWidth?: number | null;
  naturalHeight?: number | null;
}

/**
 * Pre-checks an attached image against Instagram's JPEG-only and 4:5..1.91:1 aspect ratio rules
 * before calling IMPORT_MEDIA_URL, avoiding wasted pending upload quota on guaranteed 400s.
 */
export function validateInstagramImagePrecheck(
  platforms: readonly Phase1Platform[],
  image: ImagePrecheckInput
): string | null {
  if (!platforms.includes('instagram')) {
    return null;
  }

  if (image.contentType?.startsWith('video/')) {
    return null;
  }

  if (
    image.contentType &&
    image.contentType.startsWith('image/') &&
    image.contentType !== 'image/jpeg'
  ) {
    return MESSAGES_ID.INSTAGRAM_IMAGE_JPEG_ONLY;
  }

  if (!image.url && !image.contentType) {
    return null;
  }

  if (image.url && image.contentType !== 'image/jpeg') {
    if (NON_JPEG_DATA_URL.test(image.url)) {
      return MESSAGES_ID.INSTAGRAM_IMAGE_JPEG_ONLY;
    }

    let pathname = image.url;
    try {
      pathname = new URL(image.url).pathname;
    } catch {
      // Fall back to raw string if URL parsing fails
    }

    if (NON_JPEG_IMAGE_EXTENSIONS.test(pathname)) {
      return MESSAGES_ID.INSTAGRAM_IMAGE_JPEG_ONLY;
    }
  }

  const width = image.naturalWidth ?? 0;
  const height = image.naturalHeight ?? 0;
  if (width > 0 && height > 0) {
    const ratio = width / height;
    if (ratio < INSTAGRAM_MIN_ASPECT_RATIO || ratio > INSTAGRAM_MAX_ASPECT_RATIO) {
      return MESSAGES_ID.INSTAGRAM_ASPECT_RATIO_INVALID;
    }
  }

  return null;
}

/**
 * Validates rough draft inputs (requires caption or attached image; no accounts or schedule required).
 */
export function validateExtensionDraft(input: {
  caption: string;
  hasImage: boolean;
}): string | null {
  const trimmed = input.caption.trim();
  if (trimmed.length === 0 && !input.hasImage) {
    return MESSAGES_ID.DRAFT_EMPTY;
  }
  if (trimmed.length > CAPTION_MAX_LENGTH) {
    return CAPTION_TOO_LONG_MESSAGE;
  }
  return null;
}

function isValidHttpsUrl(raw: string): boolean {
  try {
    return new URL(raw).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Builds platformOptions for API submission.
 * When `strict` is false (draft save), incomplete Pinterest options are omitted so
 * users can save rough drafts without failing strict PinterestOptionsSchema validation.
 */
export function buildExtensionPlatformOptions(input: {
  platforms: readonly Phase1Platform[];
  pinterestBoardId?: string;
  pinterestLink?: string;
  strict: boolean;
}): PlatformOptions {
  if (!input.platforms.includes('pinterest')) {
    return {};
  }

  const boardId = (input.pinterestBoardId ?? '').trim();
  const link = (input.pinterestLink ?? '').trim();

  if (input.strict || (boardId.length > 0 && isValidHttpsUrl(link))) {
    return {
      pinterest: {
        boardId,
        link,
      },
    };
  }

  return {};
}

/**
 * Returns true when the workspace role may schedule or publish directly without approval.
 */
export function canDirectScheduleOrPublish(role?: WorkspaceRole | string | null): boolean {
  return role === 'owner' || role === 'admin';
}

function isExtensionPostAuthor(
  post: Pick<ScheduledPostItem, 'user_id'>,
  currentUserId?: string | null
): boolean {
  return Boolean(currentUserId && post.user_id && post.user_id === currentUserId);
}

export function canEditExtensionPost(
  post: Pick<ScheduledPostItem, 'status' | 'user_id'>,
  role?: WorkspaceRole | string | null,
  currentUserId?: string | null
): boolean {
  if (post.status === 'draft') {
    return canDirectScheduleOrPublish(role) || isExtensionPostAuthor(post, currentUserId);
  }
  if (post.status === 'pending_approval' || post.status === 'scheduled') {
    return canDirectScheduleOrPublish(role);
  }
  return false;
}

export function canSubmitExtensionPost(
  post: Pick<ScheduledPostItem, 'status' | 'user_id'>,
  role?: WorkspaceRole | string | null,
  currentUserId?: string | null
): boolean {
  return (
    post.status === 'draft' &&
    (canDirectScheduleOrPublish(role) || isExtensionPostAuthor(post, currentUserId))
  );
}

export function canWithdrawExtensionPost(
  post: Pick<ScheduledPostItem, 'status' | 'user_id'>,
  role?: WorkspaceRole | string | null,
  currentUserId?: string | null
): boolean {
  return (
    post.status === 'pending_approval' &&
    (canDirectScheduleOrPublish(role) || isExtensionPostAuthor(post, currentUserId))
  );
}

export function canApproveOrRejectExtensionPost(
  post: Pick<ScheduledPostItem, 'status'>,
  role?: WorkspaceRole | string | null
): boolean {
  return post.status === 'pending_approval' && canDirectScheduleOrPublish(role);
}

export function canDeleteOrCancelExtensionPost(
  post: Pick<ScheduledPostItem, 'status' | 'user_id'>,
  role?: WorkspaceRole | string | null,
  currentUserId?: string | null
): boolean {
  if (post.status === 'draft' || post.status === 'pending_approval') {
    return canDirectScheduleOrPublish(role) || isExtensionPostAuthor(post, currentUserId);
  }
  if (post.status === 'scheduled' || post.status === 'processing') {
    return canDirectScheduleOrPublish(role);
  }
  return false;
}

/**
 * Formats a `Date` for `<input type="datetime-local">`.
 */
export function toLocalDateTimeInputValue(date: Date): string {
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * Formats a nullable ISO schedule timestamp cleanly for display.
 */
export function formatScheduleLabel(scheduledAt: string | null | undefined): string {
  if (!scheduledAt) {
    return 'Unscheduled';
  }
  const date = new Date(scheduledAt);
  if (Number.isNaN(date.getTime())) {
    return scheduledAt;
  }
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

/**
 * Resolves initial approval schedule defaults, preserving valid future schedules
 * and falling back to +1 hour when unscheduled or stale.
 */
export function resolveApprovalScheduleDefault(
  scheduledAt: string | null | undefined,
  now: Date = new Date()
): { mode: 'in_1_hour' | 'custom'; iso: string; localValue: string } {
  const base = Number.isNaN(now.getTime()) ? new Date() : now;
  const fallbackIso = getSchedulePresets(base)[0]!.iso;

  if (scheduledAt) {
    const parsedMs = Date.parse(scheduledAt);
    if (Number.isFinite(parsedMs) && parsedMs > base.getTime() + 60_000) {
      const date = new Date(parsedMs);
      return {
        mode: 'custom',
        iso: date.toISOString(),
        localValue: toLocalDateTimeInputValue(date),
      };
    }
  }

  return {
    mode: 'in_1_hour',
    iso: fallbackIso,
    localValue: toLocalDateTimeInputValue(new Date(fallbackIso)),
  };
}

/**
 * Builds quick schedule presets ("In 1 hour" and "Tomorrow 9:00 AM") relative to `now`.
 */
export function getSchedulePresets(now: Date = new Date()): SchedulePreset[] {
  const base = Number.isNaN(now.getTime()) ? new Date() : now;

  const inOneHour = new Date(base.getTime() + 60 * 60 * 1000);

  const tomorrow9am = new Date(base);
  tomorrow9am.setDate(tomorrow9am.getDate() + 1);
  tomorrow9am.setHours(9, 0, 0, 0);

  return [
    {
      id: 'in_1_hour',
      label: 'In 1 hour',
      iso: inOneHour.toISOString(),
    },
    {
      id: 'tomorrow_9am',
      label: 'Tomorrow 9:00 AM',
      iso: tomorrow9am.toISOString(),
    },
  ];
}
