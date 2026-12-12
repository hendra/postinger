import type { Env } from '../types';

export function isPublishingDisabledInStaging(env: Pick<Env, 'API_PUBLIC_URL' | 'POSTHOG_ENVIRONMENT'>): boolean {
  return env.POSTHOG_ENVIRONMENT?.trim().toLowerCase() === 'staging' ||
    Boolean(env.API_PUBLIC_URL?.includes('.workers.dev'));
}

export const STAGING_PUBLISHING_DISABLED_MESSAGE =
  'Penjadwalan dan publikasi dinonaktifkan di staging karena data staging menggunakan database produksi.';
