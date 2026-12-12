import type { Env } from '../types';

export function isPublishingDisabledInStaging(_env: Pick<Env, 'API_PUBLIC_URL' | 'POSTHOG_ENVIRONMENT'>): boolean {
  // Staging now uses an isolated database and Tigris bucket, so publishing is allowed.
  return false;
}

export const STAGING_PUBLISHING_DISABLED_MESSAGE =
  'Penjadwalan dan publikasi dinonaktifkan di lingkungan ini.';
