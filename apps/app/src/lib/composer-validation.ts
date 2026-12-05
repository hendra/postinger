import {
  MESSAGES_ID,
  validateCaption,
  validateMediaSelection,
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
  | 'pinterestBoard'
  | 'pinterestLink';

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
  youtubeTitle: string;
  tiktokPrivacy: string;
  pinterestBoardId?: string;
  pinterestLink?: string;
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
  'pinterestBoard',
  'pinterestLink',
];

export const SCHEDULE_LEAD_ERROR = `Waktu jadwal minimal ${SCHEDULE_LEAD_MINUTES} menit dari sekarang.`;

export function validateComposerInput(input: ComposerValidationInput): ComposerValidation {
  const errors: Partial<Record<ComposerField, string>> = {};

  const captionError = validateCaption(input.caption);
  if (captionError) errors.caption = captionError;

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

  const selectedMedia = input.file
    ? { contentType: input.file.type, sizeBytes: input.file.size }
    : (input.existingMedia ?? null);
  const mediaError = validateMediaSelection(input.platforms, selectedMedia);
  if (mediaError) errors.media = mediaError;

  if (input.platforms.includes('youtube') && !input.youtubeTitle.trim()) {
    errors.youtubeTitle = MESSAGES_ID.YOUTUBE_TITLE_INVALID;
  }
  if (input.platforms.includes('tiktok') && !input.tiktokPrivacy) {
    errors.tiktokPrivacy = MESSAGES_ID.TIKTOK_PRIVACY_REQUIRED;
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

  const firstError = COMPOSER_FIELD_ORDER.map((field) => errors[field]).find(Boolean) ?? null;
  return { errors, firstError };
}
