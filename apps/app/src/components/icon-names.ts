export const ICON_NAMES = [
  'home', 'calendar', 'analytics', 'composer', 'media', 'accounts', 'settings',
  'logout', 'plus', 'menu', 'close', 'check',
  'upload', 'clock', 'alert', 'chevron-left', 'chevron-right', 'external-link', 'sparkles',
] as const;

export type IconName = typeof ICON_NAMES[number];
