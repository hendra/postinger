import {
  ALLOWED_IMAGE_MIME_TYPES,
  ALLOWED_VIDEO_MIME_TYPES,
  MESSAGES_ID,
  type Phase1Platform,
} from './constants';

export interface MediaMetadata {
  width?: number;
  height?: number;
  durationSeconds?: number;
  contentType: string;
  sizeBytes: number;
}

export interface CarouselRuleSpec {
  minItems: number;
  maxItems: number;
  allowVideo: boolean;
  allowMixed: boolean;
}

export interface PlatformRuleSpec {
  captionMaxLength: number;
  /** Max hashtag count in caption text (Instagram only). */
  maxHashtags?: number;
  carousel?: CarouselRuleSpec;
  image?: {
    allowedMimeTypes: readonly string[];
    maxBytes: number;
    minWidth?: number;
    minHeight?: number;
    minAspectRatio?: number; // width / height
    maxAspectRatio?: number; // width / height
    requireJpeg?: boolean;
  };
  video?: {
    allowedMimeTypes: readonly string[];
    maxBytes: number;
    minWidth?: number;
    minHeight?: number;
    minDurationSeconds?: number;
    maxDurationSeconds?: number;
    /** Product-level requirement: media must be square or vertical (YouTube Shorts). */
    requireVerticalOrSquare?: boolean;
  };
}

const IMAGE_MIMES = ALLOWED_IMAGE_MIME_TYPES;
const VIDEO_MIMES = ALLOWED_VIDEO_MIME_TYPES;

export const PLATFORM_RULES: Record<Phase1Platform, PlatformRuleSpec> = {
  instagram: {
    captionMaxLength: 2200,
    maxHashtags: 30,
    carousel: {
      minItems: 2,
      maxItems: 10,
      allowVideo: false,
      allowMixed: false,
    },
    image: {
      allowedMimeTypes: IMAGE_MIMES,
      maxBytes: 8 * 1024 * 1024,
      minWidth: 320,
      minAspectRatio: 0.8,
      maxAspectRatio: 1.91,
      requireJpeg: true,
    },
    video: {
      allowedMimeTypes: ['video/mp4', 'video/quicktime'],
      maxBytes: 50 * 1024 * 1024,
      minDurationSeconds: 3,
      maxDurationSeconds: 900,
    },
  },
  facebook: {
    captionMaxLength: 63206,
    carousel: {
      minItems: 2,
      maxItems: 10,
      allowVideo: false,
      allowMixed: false,
    },
    image: {
      allowedMimeTypes: IMAGE_MIMES,
      maxBytes: 10 * 1024 * 1024,
    },
    video: {
      allowedMimeTypes: ['video/mp4', 'video/quicktime'],
      maxBytes: 50 * 1024 * 1024,
      minDurationSeconds: 1,
      maxDurationSeconds: 14400,
    },
  },
  tiktok: {
    captionMaxLength: 2200,
    video: {
      allowedMimeTypes: VIDEO_MIMES,
      maxBytes: 50 * 1024 * 1024,
      minWidth: 360,
      minHeight: 360,
      minDurationSeconds: 3,
      maxDurationSeconds: 600, // fallback; composer enforces creator_info max
    },
  },
  youtube: {
    captionMaxLength: 5000, // description limit (title handled separately)
    video: {
      allowedMimeTypes: VIDEO_MIMES,
      maxBytes: 50 * 1024 * 1024,
      minDurationSeconds: 1,
      // Approved product scope is YouTube Shorts: max 3 minutes, square/vertical.
      maxDurationSeconds: 180,
      requireVerticalOrSquare: true,
    },
  },
  threads: {
    captionMaxLength: 500,
    image: {
      allowedMimeTypes: IMAGE_MIMES,
      maxBytes: 8 * 1024 * 1024,
      minWidth: 320,
      maxAspectRatio: 10,
    },
    video: {
      allowedMimeTypes: ['video/mp4', 'video/quicktime'],
      maxBytes: 50 * 1024 * 1024,
      maxDurationSeconds: 300,
    },
  },
  pinterest: {
    captionMaxLength: 500,
    carousel: {
      minItems: 2,
      maxItems: 5,
      allowVideo: false,
      allowMixed: false,
    },
    image: {
      allowedMimeTypes: IMAGE_MIMES,
      maxBytes: 10 * 1024 * 1024,
      minWidth: 100,
      minHeight: 100,
    },
    video: {
      allowedMimeTypes: VIDEO_MIMES,
      maxBytes: 50 * 1024 * 1024,
      minDurationSeconds: 4,
      maxDurationSeconds: 900,
    },
  },
};

export function resolvePlatformCaption(
  baseCaption: string,
  platformOptions?: { captionOverride?: string }
): string {
  const override = platformOptions?.captionOverride?.trim();
  if (override) return override;
  return baseCaption.trim();
}

export function countHashtags(text: string): number {
  // Count hashtag tokens like #tag (letters/numbers/underscore/unicode).
  // Allow start or any non-tag char as boundary so punctuation-separated tags (e.g. #one,#two) count.
  const matches = text.match(/(?:^|[^\p{L}\p{N}_#])#[\p{L}\p{N}_]+/gu);
  return matches ? matches.length : 0;
}

export function validatePlatformCaption(
  platform: Phase1Platform,
  resolvedCaption: string
): string | null {
  const trimmed = resolvedCaption.trim();
  if (trimmed.length === 0) return MESSAGES_ID.CAPTION_REQUIRED;

  const rule = PLATFORM_RULES[platform];
  if (trimmed.length > rule.captionMaxLength) {
    switch (platform) {
      case 'threads':
        return MESSAGES_ID.THREADS_CAPTION_TOO_LONG;
      case 'pinterest':
        return MESSAGES_ID.PINTEREST_DESCRIPTION_TOO_LONG;
      case 'tiktok':
        return MESSAGES_ID.TIKTOK_CAPTION_TOO_LONG;
      case 'youtube':
        return MESSAGES_ID.YOUTUBE_DESCRIPTION_TOO_LONG;
      case 'instagram':
      case 'facebook':
      default:
        return `Caption untuk ${platform} maksimal ${rule.captionMaxLength} karakter.`;
    }
  }

  if (rule.maxHashtags !== undefined && countHashtags(trimmed) > rule.maxHashtags) {
    if (platform === 'instagram') return MESSAGES_ID.INSTAGRAM_HASHTAG_LIMIT;
    return `Maksimal ${rule.maxHashtags} hashtag untuk ${platform}.`;
  }

  return null;
}

function isImageContentType(contentType: string): boolean {
  return (ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(contentType);
}

function isVideoContentType(contentType: string): boolean {
  return (ALLOWED_VIDEO_MIME_TYPES as readonly string[]).includes(contentType);
}

export function validateMediaMetadata(
  platforms: readonly Phase1Platform[],
  meta: MediaMetadata | null
): string | null {
  if (!meta) return null;

  for (const platform of platforms) {
    const rule = PLATFORM_RULES[platform];
    const isImage = isImageContentType(meta.contentType);
    const isVideo = isVideoContentType(meta.contentType);

    if (isImage && rule.image) {
      const img = rule.image;
      if (img.requireJpeg && meta.contentType !== 'image/jpeg') {
        if (platform === 'instagram') return MESSAGES_ID.INSTAGRAM_IMAGE_JPEG_ONLY;
        return MESSAGES_ID.UNSUPPORTED_MIME_TYPE;
      }
      if (!(img.allowedMimeTypes as readonly string[]).includes(meta.contentType)) {
        return MESSAGES_ID.UNSUPPORTED_MIME_TYPE;
      }
      if (meta.sizeBytes > img.maxBytes) {
        if (platform === 'instagram') return MESSAGES_ID.INSTAGRAM_IMAGE_TOO_LARGE;
        if (platform === 'threads') return MESSAGES_ID.THREADS_IMAGE_TOO_LARGE;
        return MESSAGES_ID.FILE_TOO_LARGE_IMAGE;
      }
      if (meta.width !== undefined) {
        if (img.minWidth !== undefined && meta.width < img.minWidth) {
          if (platform === 'instagram') return MESSAGES_ID.INSTAGRAM_IMAGE_MIN_WIDTH;
          if (platform === 'threads') return MESSAGES_ID.THREADS_IMAGE_MIN_WIDTH;
          if (platform === 'pinterest') return MESSAGES_ID.PINTEREST_IMAGE_MIN_SIZE;
          return MESSAGES_ID.INVALID_INPUT;
        }
        if (meta.height !== undefined) {
          if (img.minHeight !== undefined && meta.height < img.minHeight) {
            if (platform === 'pinterest') return MESSAGES_ID.PINTEREST_IMAGE_MIN_SIZE;
            return MESSAGES_ID.INVALID_INPUT;
          }
          const ratio = meta.width / meta.height;
          if (img.minAspectRatio !== undefined && ratio < img.minAspectRatio) {
            if (platform === 'instagram') return MESSAGES_ID.INSTAGRAM_ASPECT_RATIO_INVALID;
            if (platform === 'threads') return MESSAGES_ID.THREADS_ASPECT_RATIO_INVALID;
            return MESSAGES_ID.INVALID_INPUT;
          }
          if (img.maxAspectRatio !== undefined && ratio > img.maxAspectRatio) {
            if (platform === 'instagram') return MESSAGES_ID.INSTAGRAM_ASPECT_RATIO_INVALID;
            if (platform === 'threads') return MESSAGES_ID.THREADS_ASPECT_RATIO_INVALID;
            return MESSAGES_ID.INVALID_INPUT;
          }
        }
      } else if (meta.height !== undefined) {
        if (img.minHeight !== undefined && meta.height < img.minHeight) {
          if (platform === 'pinterest') return MESSAGES_ID.PINTEREST_IMAGE_MIN_SIZE;
          return MESSAGES_ID.INVALID_INPUT;
        }
      }
    }

    if (isVideo && rule.video) {
      const vid = rule.video;
      if (!(vid.allowedMimeTypes as readonly string[]).includes(meta.contentType)) {
        return MESSAGES_ID.UNSUPPORTED_MIME_TYPE;
      }
      if (meta.sizeBytes > vid.maxBytes) {
        return MESSAGES_ID.FILE_TOO_LARGE_VIDEO;
      }
      if (meta.width !== undefined && vid.minWidth !== undefined && meta.width < vid.minWidth) {
        if (platform === 'tiktok') return MESSAGES_ID.TIKTOK_RESOLUTION_TOO_LOW;
        return MESSAGES_ID.INVALID_INPUT;
      }
      if (
        vid.requireVerticalOrSquare &&
        meta.width !== undefined &&
        meta.height !== undefined &&
        meta.width > meta.height
      ) {
        if (platform === 'youtube') return MESSAGES_ID.YOUTUBE_SHORTS_ORIENTATION_INVALID;
        return MESSAGES_ID.INVALID_INPUT;
      }
      if (meta.height !== undefined && vid.minHeight !== undefined && meta.height < vid.minHeight) {
        if (platform === 'tiktok') return MESSAGES_ID.TIKTOK_RESOLUTION_TOO_LOW;
        return MESSAGES_ID.INVALID_INPUT;
      }
      if (meta.durationSeconds !== undefined) {
        if (vid.minDurationSeconds !== undefined && meta.durationSeconds < vid.minDurationSeconds) {
          if (platform === 'tiktok') return MESSAGES_ID.TIKTOK_VIDEO_DURATION_INVALID;
          if (platform === 'instagram') return MESSAGES_ID.INSTAGRAM_VIDEO_DURATION_INVALID;
          if (platform === 'pinterest') return MESSAGES_ID.PINTEREST_VIDEO_DURATION_INVALID;
          if (platform === 'youtube') return MESSAGES_ID.YOUTUBE_VIDEO_DURATION_INVALID;
          return MESSAGES_ID.INVALID_INPUT;
        }
        if (vid.maxDurationSeconds !== undefined && meta.durationSeconds > vid.maxDurationSeconds) {
          if (platform === 'tiktok') return MESSAGES_ID.TIKTOK_VIDEO_DURATION_INVALID;
          if (platform === 'instagram') return MESSAGES_ID.INSTAGRAM_VIDEO_DURATION_INVALID;
          if (platform === 'threads') return MESSAGES_ID.THREADS_VIDEO_TOO_LONG;
          if (platform === 'facebook') return MESSAGES_ID.FACEBOOK_VIDEO_TOO_LONG;
          if (platform === 'pinterest') return MESSAGES_ID.PINTEREST_VIDEO_DURATION_INVALID;
          if (platform === 'youtube') return MESSAGES_ID.YOUTUBE_SHORTS_DURATION_INVALID;
          return MESSAGES_ID.INVALID_INPUT;
        }
      }
    }

    // If platform doesn't support the media kind at all, let existing mediaRequirementError handle it.
    if (isImage && !rule.image) {
      // no image support (tiktok, youtube) - leave to mediaRequirementError
    }
    if (isVideo && !rule.video) {
      // no video support - none in current matrix
    }
  }

  return null;
}

export function validateMediaMetadataList(
  platforms: readonly Phase1Platform[],
  items: readonly MediaMetadata[]
): string | null {
  for (const item of items) {
    const err = validateMediaMetadata(platforms, item);
    if (err) return err;
  }
  return null;
}
