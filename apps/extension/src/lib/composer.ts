import {
  CAPTION_MAX_LENGTH,
  MESSAGES_ID,
  PLATFORM_RULES,
  validateCaption,
  validatePlatformCaption,
  type Phase1Platform,
} from '@postinger/shared';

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
  if (!platforms.includes('instagram') || !image.url) {
    return null;
  }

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
