import {
  CAPTION_MAX_LENGTH,
  MESSAGES_ID,
  PLATFORM_RULES,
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

  let tightest = Number.POSITIVE_INFINITY;
  for (const platform of platforms) {
    const limit = PLATFORM_RULES[platform].captionMaxLength;
    if (limit < tightest) {
      tightest = limit;
    }
  }

  return Number.isFinite(tightest) ? tightest : CAPTION_MAX_LENGTH;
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

  if (input.caption.trim().length === 0) {
    return MESSAGES_ID.CAPTION_REQUIRED;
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
