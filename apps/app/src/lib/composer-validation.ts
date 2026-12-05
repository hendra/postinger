import { validateMediaSelection, type Phase1Platform } from '@postinger/shared';
import { datetimeLocalToIso } from './timezone';

export type ComposerField = 'caption' | 'media' | 'schedule' | 'accounts' | 'youtubeTitle' | 'tiktokPrivacy';

export interface ComposerValidationInput {
  caption: string;
  platforms: readonly Phase1Platform[];
  selectedAccountCount: number;
  publishNow: boolean;
  scheduledLocal: string;
  timezone?: string | null;
  file: { type: string; size: number } | null;
  youtubeTitle: string;
  tiktokPrivacy: string;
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
];

export function validateComposerInput(input: ComposerValidationInput): ComposerValidation {
  const errors: Partial<Record<ComposerField, string>> = {};

  if (!input.caption.trim()) errors.caption = 'Caption wajib diisi.';

  const mediaError = validateMediaSelection(
    input.platforms,
    input.file ? { contentType: input.file.type, sizeBytes: input.file.size } : null
  );
  if (mediaError) errors.media = mediaError;

  if (input.selectedAccountCount === 0) errors.accounts = 'Pilih minimal satu akun tujuan.';

  if (!input.publishNow) {
    if (!input.scheduledLocal) {
      errors.schedule = 'Waktu jadwal wajib diisi.';
    } else {
      const when = new Date(datetimeLocalToIso(input.scheduledLocal, input.timezone));
      if (Number.isNaN(when.getTime())) errors.schedule = 'Format waktu jadwal tidak valid.';
      else if (when.getTime() < Date.now() - 60_000) errors.schedule = 'Waktu jadwal harus sekarang atau di masa depan.';
    }
  }

  if (input.platforms.includes('youtube') && !input.youtubeTitle.trim()) {
    errors.youtubeTitle = 'Judul video wajib diisi, maksimal 100 karakter.';
  }
  if (input.platforms.includes('tiktok') && !input.tiktokPrivacy) {
    errors.tiktokPrivacy = 'Pilih tingkat privasi untuk postingan TikTok.';
  }

  const firstError = COMPOSER_FIELD_ORDER.map((field) => errors[field]).find(Boolean) ?? null;
  return { errors, firstError };
}
