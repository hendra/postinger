import { describe, expect, it } from 'bun:test';
import { ICON_NAMES } from './icon-names';

describe('dashboard icon set', () => {
  it('contains the navigation and action icons used by the workspace shell', () => {
    expect(ICON_NAMES).toEqual(expect.arrayContaining([
      'home', 'calendar', 'analytics', 'composer', 'media', 'accounts', 'settings',
      'logout', 'plus', 'menu', 'close', 'check',
      'upload', 'clock', 'alert', 'chevron-left', 'chevron-right', 'external-link', 'sparkles',
    ]));
  });
});
