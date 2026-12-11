import type { Phase1Platform } from './constants';

/**
 * Centralized public-availability policy for social platforms (D8).
 *
 * All six platform implementations (OAuth, publishers, DB types, shared rules)
 * are retained. This table only controls whether a platform may be newly
 * connected or used to publish through the product until the required provider
 * approvals and live integration verification are complete.
 *
 * Threads and Pinterest must stay disabled for new public use until their
 * provider approvals are complete. Instagram, Facebook, TikTok and YouTube
 * remain available for product flows, but are still subject to provider
 * verification before public launch readiness is declared.
 */
export interface PlatformAvailability {
  /** Whether new connections and new publishing are allowed. */
  available: boolean;
  /** User-facing explanation. */
  reason: string | null;
}

export const PLATFORM_AVAILABILITY: Record<Phase1Platform, PlatformAvailability> = {
  youtube: { available: true, reason: null },
  instagram: { available: true, reason: null },
  facebook: { available: true, reason: null },
  tiktok: { available: true, reason: null },
  threads: {
    available: false,
    reason: 'Threads belum tersedia untuk koneksi baru sampai persetujuan provider selesai.',
  },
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
