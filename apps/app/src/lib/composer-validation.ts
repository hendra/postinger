import {
  MESSAGES_ID,
  mediaRequirementError,
  validateCaption,
  validateMediaFile,
  validateMediaSelection,
  validatePlatformCaption,
  validateMediaMetadata,
  validateMediaMetadataList,
  resolvePlatformCaption,
  type Phase1Platform,
} from '@postinger/shared';
import { SCHEDULE_LEAD_MINUTES, datetimeLocalToIso } from './timezone';

/**
 * One place that decides whether the composer may submit. It reuses the shared
 * caption/media rules so client feedback cannot drift from the API contract.
 */
export type ComposerField =
  | 'caption'
  | 'media'
  | 'schedule'
  | 'accounts'
  | 'youtubeTitle'
  | 'tiktokPrivacy'
  | 'tiktokMusicConsent'
  | 'pinterestBoard'
  | 'pinterestLink'
  | 'threads'
  | 'threadsTopicTag';

export interface TikTokCreatorInfoLike {
  maxVideoPostDurationSec?: number;
}

export interface ComposerValidationInput {
  caption: string;
  platforms: readonly Phase1Platform[];
  selectedAccountCount: number;
  publishNow: boolean;
  scheduledLocal: string;
  minLocal: string;
  timezone?: string | null;
  /** A selected `File` (or any object with its type/size), if any. */
  file: { type: string; size: number } | null;
  /** Existing media asset selected from library (alternative to file). */
  existingMedia?: { contentType: string; sizeBytes: number } | null;
  /** Multi-media carousel items (takes precedence over file/existingMedia when provided). */
  mediaItems?: ReadonlyArray<{
    contentType: string;
    sizeBytes: number;
    metadata?: { width?: number; height?: number; durationSeconds?: number } | null;
  }>;
  youtubeTitle: string;
  tiktokPrivacy: string;
  pinterestBoardId?: string;
  pinterestLink?: string;
  mediaMetadata?: { width?: number; height?: number; durationSeconds?: number } | null;
  platformCaptions?: Partial<Record<Phase1Platform, string>>;
  tiktokCreatorInfo?: TikTokCreatorInfoLike | null;
  tiktokCommercialContent?: 'none' | 'your_brand' | 'branded_content' | 'both' | '';
  tiktokMusicConsent?: boolean;
  youtubeMadeForKids?: boolean;
  threadsReplyControl?: string;
  threadsTopicTag?: string;
  altTexts?: Partial<Record<Phase1Platform, string>>;
}

export interface ComposerValidation {
  errors: Partial<Record<ComposerField, string>>;
  firstError: string | null;
}

export const COMPOSER_FIELD_ORDER: readonly ComposerField[] = [
  'caption',
  'media',
  'schedule',
  'accounts',
  'youtubeTitle',
  'tiktokPrivacy',
  'tiktokMusicConsent',
  'pinterestBoard',
  'pinterestLink',
  'threads',
  'threadsTopicTag',
];

export const SCHEDULE_LEAD_ERROR = `Waktu jadwal minimal ${SCHEDULE_LEAD_MINUTES} menit dari sekarang.`;

export function validateComposerInput(input: ComposerValidationInput): ComposerValidation {
  const errors: Partial<Record<ComposerField, string>> = {};

  const captionError = validateCaption(input.caption);
  if (captionError) errors.caption = captionError;

  // Per-platform caption rules (override or base caption)
  for (const platform of input.platforms) {
    const override = input.platformCaptions?.[platform];
    const resolved = resolvePlatformCaption(input.caption, override ? { captionOverride: override } : undefined);
    const perPlatformErr = validatePlatformCaption(platform, resolved);
    if (perPlatformErr) {
      // Prefer a platform-specific field when obvious, else attach to caption.
      if (platform === 'threads') errors.threads = perPlatformErr;
      if (!errors.caption) errors.caption = perPlatformErr;
    }
  }

  if (input.selectedAccountCount === 0) {
    errors.accounts = 'Pilih minimal satu akun tujuan.';
  }

  if (!input.publishNow) {
    if (!input.scheduledLocal) {
      errors.schedule = 'Waktu jadwal wajib diisi.';
    } else {
      const when = new Date(datetimeLocalToIso(input.scheduledLocal, input.timezone));
      if (Number.isNaN(when.getTime())) {
        errors.schedule = 'Format waktu jadwal tidak valid.';
      } else if (input.minLocal) {
        const min = new Date(datetimeLocalToIso(input.minLocal, input.timezone));
        if (!Number.isNaN(min.getTime()) && when.getTime() < min.getTime()) {
          errors.schedule = SCHEDULE_LEAD_ERROR;
        }
      }
    }
  }

  if (input.mediaItems !== undefined) {
    if (input.mediaItems.length === 0) {
      const mediaError = mediaRequirementError(input.platforms, null);
      if (mediaError) errors.media = mediaError;
    } else {
      for (const item of input.mediaItems) {
        const fileErr = validateMediaFile({ contentType: item.contentType, sizeBytes: item.sizeBytes });
        if (fileErr) { errors.media = fileErr; break; }
      }
      if (!errors.media) {
        const reqErr = mediaRequirementError(input.platforms, input.mediaItems.map((i) => i.contentType));
        if (reqErr) errors.media = reqErr;
      }
      if (!errors.media) {
        const metaErr = validateMediaMetadataList(
          input.platforms,
          input.mediaItems.map((i) => ({
            contentType: i.contentType,
            sizeBytes: i.sizeBytes,
            width: i.metadata?.width,
            height: i.metadata?.height,
            durationSeconds: i.metadata?.durationSeconds,
          }))
        );
        if (metaErr) errors.media = metaErr;
      }
      const firstDur = input.mediaItems[0]?.metadata?.durationSeconds;
      if (!errors.media && input.platforms.includes('tiktok') && firstDur !== undefined) {
        const max = input.tiktokCreatorInfo?.maxVideoPostDurationSec;
        if (typeof max === 'number' && firstDur > max) {
          errors.media = MESSAGES_ID.TIKTOK_VIDEO_DURATION_INVALID;
        }
      }
    }
  } else {
    const selectedMedia = input.file
      ? { contentType: input.file.type, sizeBytes: input.file.size }
      : (input.existingMedia ?? null);
    const mediaError = validateMediaSelection(input.platforms, selectedMedia);
    if (mediaError) errors.media = mediaError;

    // Metadata-aware validation (dimensions/duration)
    if (!errors.media && selectedMedia) {
      const metaErr = validateMediaMetadata(input.platforms, {
        contentType: selectedMedia.contentType,
        sizeBytes: selectedMedia.sizeBytes,
        width: input.mediaMetadata?.width,
        height: input.mediaMetadata?.height,
        durationSeconds: input.mediaMetadata?.durationSeconds,
      });
      if (metaErr) errors.media = metaErr;
    }

    // TikTok creator max duration
    if (!errors.media && input.platforms.includes('tiktok') && input.mediaMetadata?.durationSeconds !== undefined) {
      const max = input.tiktokCreatorInfo?.maxVideoPostDurationSec;
      if (typeof max === 'number' && input.mediaMetadata.durationSeconds > max) {
        errors.media = MESSAGES_ID.TIKTOK_VIDEO_DURATION_INVALID;
      }
    }
  }

  if (input.platforms.includes('youtube') && !input.youtubeTitle.trim()) {
    errors.youtubeTitle = MESSAGES_ID.YOUTUBE_TITLE_INVALID;
  }
  if (input.platforms.includes('tiktok')) {
    if (!input.tiktokPrivacy) {
      errors.tiktokPrivacy = MESSAGES_ID.TIKTOK_PRIVACY_REQUIRED;
    }
    if (input.tiktokMusicConsent === false) {
      errors.tiktokMusicConsent = MESSAGES_ID.TIKTOK_MUSIC_CONSENT_REQUIRED;
    }
    const branded = input.tiktokCommercialContent === 'branded_content' || input.tiktokCommercialContent === 'both';
    if (branded && input.tiktokPrivacy === 'SELF_ONLY') {
      errors.tiktokPrivacy = MESSAGES_ID.TIKTOK_BRANDED_SELF_ONLY_CONFLICT;
    }
  }
  if (input.platforms.includes('pinterest') && !(input.pinterestBoardId || '').trim()) {
    errors.pinterestBoard = MESSAGES_ID.PINTEREST_BOARD_REQUIRED;
  }
  if (input.platforms.includes('pinterest')) {
    const link = (input.pinterestLink || '').trim();
    if (!link) errors.pinterestLink = MESSAGES_ID.PINTEREST_LINK_REQUIRED;
    else {
      try {
        const u = new URL(link);
        if (u.protocol !== 'https:') errors.pinterestLink = MESSAGES_ID.PINTEREST_LINK_INVALID;
      } catch {
        errors.pinterestLink = MESSAGES_ID.PINTEREST_LINK_INVALID;
      }
    }
  }

  if (input.platforms.includes('threads') && input.threadsTopicTag) {
    const tag = input.threadsTopicTag.trim();
    if (tag && (tag.length > 50 || tag.includes('.') || tag.includes('&'))) {
      errors.threadsTopicTag = MESSAGES_ID.THREADS_TOPIC_TAG_INVALID;
    }
  }

  const firstError = COMPOSER_FIELD_ORDER.map((field) => errors[field]).find(Boolean) ?? null;
  return { errors, firstError };
}
