import { describe, expect, it } from 'bun:test';
import { PLATFORM_META, SOCIAL_PLATFORMS } from './social-platforms';

describe('social platform icon metadata', () => {
  it('covers all six supported platforms with labels and colors', () => {
    expect(SOCIAL_PLATFORMS).toEqual([
      'youtube', 'instagram', 'facebook', 'tiktok', 'threads', 'pinterest',
    ]);
    for (const platform of SOCIAL_PLATFORMS) {
      expect(PLATFORM_META[platform].label.length).toBeGreaterThan(0);
      expect(PLATFORM_META[platform].color).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(PLATFORM_META[platform].bg).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
  });
});
