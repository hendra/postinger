import { describe, expect, it } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const appRoot = resolve(import.meta.dir, '../..');

describe('PWA manifest and icons', () => {
  it('provides a valid manifest with shortcuts, share_target, and icons', () => {
    const raw = readFileSync(resolve(appRoot, 'public/manifest.webmanifest'), 'utf8');
    const manifest = JSON.parse(raw);
    expect(manifest.lang).toBe('id');
    expect(manifest.display).toBe('standalone');
    expect(manifest.theme_color).toBe('#6D5EFC');
    expect(manifest.share_target.action).toBe('/share-target');
    expect(manifest.share_target.method).toBe('POST');
    expect(manifest.shortcuts.length).toBeGreaterThanOrEqual(3);
    for (const icon of manifest.icons) {
      const filePath = resolve(appRoot, 'public', icon.src.replace(/^\//, ''));
      expect(existsSync(filePath)).toBe(true);
    }
    expect(existsSync(resolve(appRoot, 'public/icons/apple-touch-icon-180.png'))).toBe(true);
    expect(existsSync(resolve(appRoot, 'public/offline.html'))).toBe(true);
  });
});
