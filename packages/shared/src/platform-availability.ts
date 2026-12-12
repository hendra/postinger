import type { Phase1Platform } from './constants';

/**
 * Centralized production publishing availability for social platforms.
 * Publishing is enabled for Instagram, Facebook, TikTok, YouTube, and Threads.
 * Pinterest keeps its provider and data-management code but cannot publish until
 * its activation requirements are complete.
 */
export interface PlatformAvailability {
  /** Whether production publishing is allowed. */
  available: boolean;
  /** User-facing explanation. */
  reason: string | null;
}

export const PLATFORM_AVAILABILITY: Record<Phase1Platform, PlatformAvailability> = {
  youtube: { available: true, reason: null },
  instagram: { available: true, reason: null },
  facebook: { available: true, reason: null },
  tiktok: { available: true, reason: null },
  threads: { available: true, reason: null },
  pinterest: {
    available: false,
    reason: 'Pinterest belum tersedia untuk koneksi baru sampai persetujuan provider selesai.',
  },
};

export function getPlatformAvailability(platform: Phase1Platform): PlatformAvailability {
  return PLATFORM_AVAILABILITY[platform] ?? { available: false, reason: 'Platform tidak tersedia.' };
}

export function isPlatformAvailable(platform: string): boolean {
  return (PLATFORM_AVAILABILITY as Record<string, PlatformAvailability | undefined>)[platform]?.available === true;
}

export function availablePublicPlatforms(): Phase1Platform[] {
  return (Object.keys(PLATFORM_AVAILABILITY) as Phase1Platform[]).filter((p) => PLATFORM_AVAILABILITY[p].available);
}
