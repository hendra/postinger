import type { MeResponse } from '../lib/types';
import type { IconName } from './icon-names';

export type NavItem = { href: string; label: string; icon: IconName };

export type ShellIdentity = {
  workspaceName: string;
  roleLabel: string;
  timezone: string;
  userName: string;
  userEmail: string;
};

const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
};

export function formatShellIdentity(me?: MeResponse): ShellIdentity {
  const workspaceName = me?.workspace?.name?.trim() || 'Workspace';
  const rawRole = me?.workspace?.role ?? 'member';
  const roleLabel = ROLE_LABELS[rawRole] ?? 'Member';
  const timezone = me?.profile?.timezone?.trim() || 'Asia/Jakarta';
  const userName = me?.profile?.full_name?.trim() || 'Pengguna';
  const userEmail = me?.profile?.email?.trim() || '';
  return { workspaceName, roleLabel, timezone, userName, userEmail };
}

export const workspaceNav: NavItem[] = [
  { href: '/', label: 'Antrian', icon: 'home' },
  { href: '/calendar', label: 'Kalender', icon: 'calendar' },
  { href: '/analytics', label: 'Analitik', icon: 'analytics' },
];

export const publishingNav: NavItem[] = [
  { href: '/composer', label: 'Buat Post', icon: 'composer' },
  { href: '/bulk', label: 'Impor CSV', icon: 'upload' },
  { href: '/media', label: 'Media', icon: 'media' },
  { href: '/accounts', label: 'Akun Sosial', icon: 'accounts' },
];

export const mobilePrimaryNav: NavItem[] = workspaceNav;

export const mobileMoreNav: NavItem[] = [
  { href: '/bulk', label: 'Impor CSV', icon: 'upload' },
  { href: '/media', label: 'Media', icon: 'media' },
  { href: '/accounts', label: 'Akun Sosial', icon: 'accounts' },
  { href: '/settings', label: 'Pengaturan', icon: 'settings' },
];
