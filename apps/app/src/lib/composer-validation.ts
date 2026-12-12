import {
  CAPTION_MAX_LENGTH,
  CAPTION_TOO_LONG_MESSAGE,
  MAX_CAROUSEL_ITEMS,
  MESSAGES_ID,
  PLATFORM_RULES,
  mediaRequirementError,
  validateCaption,
  validateMediaFile,
  validateMediaSelection,
  validatePlatformCaption,
  validateMediaMetadata,
  validateMediaMetadataList,
  resolvePlatformCaption,
  type Phase1Platform,
} from '@jadwaloka/shared';
import { SCHEDULE_LEAD_MINUTES, datetimeLocalToIso } from './timezone';
import type { Platform, PlatformOptions, Post, WorkspaceRole } from './types';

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
  requireSchedule?: boolean;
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
    unhydrated?: boolean;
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
  instagramMode?: 'feed' | 'reel' | 'story';
  facebookMode?: 'post' | 'reel' | 'story';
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

function parseLocalDatetimeMs(local: string, timezone?: string | null): number | null {
  try {
    const ms = Date.parse(datetimeLocalToIso(local, timezone));
    return Number.isFinite(ms) ? ms : null;
  } catch {
    return null;
  }
}

export const SCHEDULE_LEAD_ERROR = `Waktu jadwal minimal ${SCHEDULE_LEAD_MINUTES} menit dari sekarang.`;

export function validateComposerInput(input: ComposerValidationInput): ComposerValidation {
  const errors: Partial<Record<ComposerField, string>> = {};

  const storyOnly =
    input.platforms.length > 0 &&
    input.platforms.every((p) => (p === 'instagram' && input.instagramMode === 'story') || (p === 'facebook' && input.facebookMode === 'story'));
  const captionError = validateCaption(input.caption);
  if (captionError && !(storyOnly && captionError === MESSAGES_ID.CAPTION_REQUIRED)) {
    errors.caption = captionError;
  }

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
      if (input.requireSchedule !== false) {
        errors.schedule = 'Waktu jadwal wajib diisi.';
      }
    } else {
      const whenMs = parseLocalDatetimeMs(input.scheduledLocal, input.timezone);
      if (whenMs === null) {
        errors.schedule = 'Format waktu jadwal tidak valid.';
      } else if (input.minLocal) {
        const minMs = parseLocalDatetimeMs(input.minLocal, input.timezone);
        if (minMs !== null && whenMs < minMs) {
          errors.schedule = SCHEDULE_LEAD_ERROR;
        }
      }
    }
  }

  if (input.mediaItems !== undefined) {
    if (input.mediaItems.length === 0) {
      const mediaError = mediaRequirementError(input.platforms, null);
      if (mediaError) errors.media = mediaError;
    } else if (input.mediaItems.length > MAX_CAROUSEL_ITEMS) {
      errors.media = MESSAGES_ID.CAROUSEL_TOO_MANY_ITEMS;
    } else {
      const hydratedItems = input.mediaItems.filter((item) => !item.unhydrated && Boolean(item.contentType));
      for (const item of hydratedItems) {
        const fileErr = validateMediaFile({ contentType: item.contentType, sizeBytes: item.sizeBytes });
        if (fileErr) { errors.media = fileErr; break; }
      }
      if (!errors.media) {
        if (hydratedItems.length === input.mediaItems.length) {
          const reqErr = mediaRequirementError(input.platforms, input.mediaItems.map((i) => i.contentType));
          if (reqErr) errors.media = reqErr;
        } else {
          if (input.mediaItems.length > 1) {
            for (const platform of input.platforms) {
              const carousel = PLATFORM_RULES[platform].carousel;
              if (!carousel) {
                errors.media = MESSAGES_ID.CAROUSEL_PLATFORM_NOT_SUPPORTED;
                break;
              }
              if (input.mediaItems.length > carousel.maxItems) {
                errors.media =
                  platform === 'pinterest'
                    ? MESSAGES_ID.PINTEREST_CAROUSEL_MAX_ITEMS
                    : MESSAGES_ID.CAROUSEL_TOO_MANY_ITEMS;
                break;
              }
              if (!carousel.allowVideo && hydratedItems.some((i) => i.contentType.startsWith('video/'))) {
                errors.media =
                  platform === 'pinterest'
                    ? MESSAGES_ID.PINTEREST_CAROUSEL_IMAGE_ONLY
                    : MESSAGES_ID.MEDIA_TYPE_MISMATCH;
                break;
              }
            }
          }
          if (!errors.media && hydratedItems.length > 0) {
            const reqErr = mediaRequirementError(input.platforms, hydratedItems.map((i) => i.contentType));
            if (reqErr) errors.media = reqErr;
          }
        }
      }
      if (!errors.media && hydratedItems.length > 0) {
        const metaErr = validateMediaMetadataList(
          input.platforms,
          hydratedItems.map((i) => ({
            contentType: i.contentType,
            sizeBytes: i.sizeBytes,
            width: i.metadata?.width,
            height: i.metadata?.height,
            durationSeconds: i.metadata?.durationSeconds,
          }))
        );
        if (metaErr) errors.media = metaErr;
      }
      const firstDur = hydratedItems[0]?.metadata?.durationSeconds;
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

export function canDirectPublishOrSchedule(role?: WorkspaceRole | null): boolean {
  return role === 'owner' || role === 'admin';
}

export function resolveComposerEditTransition(
  prevEditId: string | null,
  nextEditId: string | null
): { shouldReset: boolean; shouldFetch: boolean } {
  return {
    shouldReset: prevEditId !== nextEditId,
    shouldFetch: Boolean(nextEditId),
  };
}

export function validateDraftInput(input: {
  caption: string;
  mediaCount: number;
  scheduledLocal?: string;
  timezone?: string | null;
}): string | null {
  const trimmed = input.caption.trim();
  if (trimmed.length === 0 && input.mediaCount === 0) {
    return MESSAGES_ID.DRAFT_EMPTY;
  }
  if (trimmed.length > CAPTION_MAX_LENGTH) {
    return CAPTION_TOO_LONG_MESSAGE;
  }
  if (input.scheduledLocal) {
    if (parseLocalDatetimeMs(input.scheduledLocal, input.timezone) === null) {
      return 'Format waktu jadwal tidak valid.';
    }
  }
  return null;
}

export interface PlatformOptionsFormState {
  platforms: readonly Platform[];
  platformCaptions: Partial<Record<Platform, string>>;
  ytTitle: string;
  ytDesc: string;
  ytPrivacy: 'private' | 'public' | 'unlisted';
  ytMadeForKids: boolean;
  ytTags: string;
  ttPrivacy: string;
  ttComment: boolean;
  ttDuet: boolean;
  ttStitch: boolean;
  ttCommercial: 'none' | 'your_brand' | 'branded_content' | 'both';
  ttMusicConsent: boolean;
  threadsReplyControl: 'everyone' | 'accounts_you_follow' | 'mentioned_only';
  threadsTopicTag: string;
  threadsAltText: string;
  pinterestBoardId: string;
  pinterestLink: string;
  pinterestTitle: string;
  pinterestAltText: string;
  instagramAltText: string;
  instagramMode?: 'feed' | 'reel' | 'story';
  facebookMode?: 'post' | 'reel' | 'story';
}

function isValidHttpsUrl(raw: string): boolean {
  try {
    return new URL(raw).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Builds `platformOptions` for API submission.
 * In `strict: false` (saving a rough draft), omits incomplete required platform
 * sub-objects so users can save half-finished drafts without hitting schema errors.
 */
export function buildPlatformOptionsPayload(
  state: PlatformOptionsFormState,
  options: { strict: boolean; includeEmptyOptional?: boolean }
): Record<string, unknown> {
  const { platforms, platformCaptions } = state;
  const { strict, includeEmptyOptional = false } = options;
  const out: Record<string, unknown> = {};

  if (platforms.includes('youtube')) {
    const title = state.ytTitle.trim();
    const override = platformCaptions.youtube?.trim();
    const validOverride =
      override && (strict || override.length <= PLATFORM_RULES.youtube.captionMaxLength)
        ? override
        : undefined;
    if (strict || title.length > 0) {
      out.youtube = {
        title,
        description: state.ytDesc,
        privacyStatus: state.ytPrivacy,
        selfDeclaredMadeForKids: state.ytMadeForKids,
        ...(state.ytTags.trim()
          ? { tags: state.ytTags.split(',').map((t) => t.trim()).filter(Boolean) }
          : {}),
        ...(validOverride ? { captionOverride: validOverride } : {}),
      };
    }
  }

  if (platforms.includes('tiktok')) {
    const branded =
      state.ttCommercial === 'branded_content' || state.ttCommercial === 'both';
    const validForSchema =
      Boolean(state.ttPrivacy) &&
      state.ttMusicConsent === true &&
      !(branded && state.ttPrivacy === 'SELF_ONLY');
    const override = platformCaptions.tiktok?.trim();
    const validOverride =
      override && (strict || override.length <= PLATFORM_RULES.tiktok.captionMaxLength)
        ? override
        : undefined;
    if (strict || validForSchema) {
      out.tiktok = {
        privacyLevel: state.ttPrivacy,
        disableComment: state.ttComment,
        disableDuet: state.ttDuet,
        disableStitch: state.ttStitch,
        commercialContent: state.ttCommercial,
        musicConsent: state.ttMusicConsent,
        ...(validOverride ? { captionOverride: validOverride } : {}),
      };
    }
  }

  if (platforms.includes('threads')) {
    const topicTag = state.threadsTopicTag.trim();
    const validTopicTag =
      topicTag &&
      (strict || (topicTag.length <= 50 && !topicTag.includes('.') && !topicTag.includes('&')))
        ? topicTag
        : undefined;
    const altText = state.threadsAltText.trim();
    const override = platformCaptions.threads?.trim();
    const validOverride =
      override && (strict || override.length <= PLATFORM_RULES.threads.captionMaxLength)
        ? override
        : undefined;
    const hasCustom =
      state.threadsReplyControl !== 'everyone' ||
      Boolean(validTopicTag) ||
      Boolean(altText) ||
      Boolean(validOverride);
    if (strict || includeEmptyOptional || hasCustom) {
      out.threads = {
        replyControl: state.threadsReplyControl,
        ...(validTopicTag ? { topicTag: validTopicTag } : {}),
        ...(altText ? { altText: altText.slice(0, 1000) } : {}),
        ...(validOverride ? { captionOverride: validOverride } : {}),
      };
    }
  }

  if (platforms.includes('pinterest')) {
    const boardId = state.pinterestBoardId.trim();
    const link = state.pinterestLink.trim();
    const validForSchema = Boolean(boardId) && isValidHttpsUrl(link);
    const override = platformCaptions.pinterest?.trim();
    const validOverride =
      override && (strict || override.length <= PLATFORM_RULES.pinterest.captionMaxLength)
        ? override
        : undefined;
    if (strict || validForSchema) {
      out.pinterest = {
        boardId,
        link,
        ...(state.pinterestTitle.trim() ? { title: state.pinterestTitle.trim().slice(0, 100) } : {}),
        ...(state.pinterestAltText.trim()
          ? { altText: state.pinterestAltText.trim().slice(0, 500) }
          : {}),
        ...(validOverride ? { captionOverride: validOverride } : {}),
      };
    }
  }

  if (platforms.includes('instagram')) {
    const altText = state.instagramAltText.trim();
    const override = platformCaptions.instagram?.trim();
    const validOverride =
      override && (strict || override.length <= PLATFORM_RULES.instagram.captionMaxLength)
        ? override
        : undefined;
    if (strict || includeEmptyOptional || altText || validOverride || (state.instagramMode ?? 'feed') !== 'feed') {
      out.instagram = {
        mode: state.instagramMode ?? 'feed',
        ...(altText ? { altText: altText.slice(0, 1000) } : {}),
        ...(validOverride ? { captionOverride: validOverride } : {}),
      };
    }
  }

  if (platforms.includes('facebook')) {
    const override = platformCaptions.facebook?.trim();
    const validOverride =
      override && (strict || override.length <= PLATFORM_RULES.facebook.captionMaxLength)
        ? override
        : undefined;
    if (strict || includeEmptyOptional || validOverride || (state.facebookMode ?? 'post') !== 'post') {
      out.facebook = {
        mode: state.facebookMode ?? 'post',
        ...(validOverride ? { captionOverride: validOverride } : {}),
      };
    }
  }

  return out;
}

export function extractPostPlatformOptions(
  post: Pick<Post, 'platform_options' | 'post_targets'>
): PlatformOptions {
  const merged: Record<string, Record<string, unknown>> = {};
  const base =
    post.platform_options && typeof post.platform_options === 'object'
      ? (post.platform_options as Record<string, unknown>)
      : {};
  for (const [platform, opts] of Object.entries(base)) {
    if (opts && typeof opts === 'object') {
      merged[platform] = { ...(opts as Record<string, unknown>) };
    }
  }
  for (const target of post.post_targets ?? []) {
    if (target.platform_options && typeof target.platform_options === 'object') {
      merged[target.platform] = {
        ...(merged[target.platform] ?? {}),
        ...(target.platform_options as Record<string, unknown>),
      };
    }
  }
  return merged as PlatformOptions;
}
