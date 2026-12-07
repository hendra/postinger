import type { IconName } from './icon-names';

export type NavItem = { href: string; label: string; icon: IconName };

export const workspaceNav: NavItem[] = [
  { href: '/', label: 'Antrian', icon: 'home' },
  { href: '/calendar', label: 'Kalender', icon: 'calendar' },
  { href: '/analytics', label: 'Analitik', icon: 'analytics' },
];

export const publishingNav: NavItem[] = [
  { href: '/composer', label: 'Buat Post', icon: 'composer' },
  { href: '/bulk', label: 'Impor CSV', icon: 'media' },
  { href: '/media', label: 'Media', icon: 'media' },
  { href: '/accounts', label: 'Akun Sosial', icon: 'accounts' },
];

export const mobilePrimaryNav: NavItem[] = workspaceNav;

export const mobileMoreNav: NavItem[] = [
  { href: '/bulk', label: 'Impor CSV', icon: 'media' },
  { href: '/media', label: 'Media', icon: 'media' },
  { href: '/accounts', label: 'Akun Sosial', icon: 'accounts' },
  { href: '/settings', label: 'Pengaturan', icon: 'settings' },
];
