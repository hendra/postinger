export const ICON_NAMES = [
  'home', 'calendar', 'analytics', 'composer', 'media', 'accounts', 'settings',
  'logout', 'plus', 'menu', 'close', 'check',
] as const;

export type IconName = typeof ICON_NAMES[number];
