import type { Platform } from '../lib/types';

export const SOCIAL_PLATFORMS: readonly Platform[] = [
  'youtube',
  'instagram',
  'facebook',
  'tiktok',
  'threads',
  'pinterest',
] as const;

export const PLATFORM_META: Record<Platform, { label: string; color: string; bg: string }> = {
  youtube: { label: 'YouTube', color: '#DC2626', bg: '#FEF2F2' },
  instagram: { label: 'Instagram', color: '#DB2777', bg: '#FDF2F8' },
  facebook: { label: 'Facebook', color: '#2563EB', bg: '#EFF6FF' },
  tiktok: { label: 'TikTok', color: '#0F172A', bg: '#F1F5F9' },
  threads: { label: 'Threads', color: '#18181B', bg: '#F4F4F5' },
  pinterest: { label: 'Pinterest', color: '#E11D48', bg: '#FFF1F2' },
};
