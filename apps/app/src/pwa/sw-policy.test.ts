import { describe, expect, it } from 'bun:test';
import { classifySwRequest } from './sw-policy';
import { buildServiceWorkerSource } from './sw-template';

const ORIGIN = 'https://app.jadwaloka.id';

describe('classifySwRequest', () => {
  it('routes POST /share-target to share-target handler', () => {
    expect(classifySwRequest(new URL(`${ORIGIN}/share-target`), 'POST', 'navigate', ORIGIN)).toBe('share-target');
  });

  it('keeps API, cross-origin, and auth/OAuth routes strictly network-only', () => {
    for (const path of ['/v1/posts', '/v1/me', '/auth/callback?code=123', '/oauth/authorize', '/session-bridge', '/signout']) {
      expect(classifySwRequest(new URL(`${ORIGIN}${path}`), 'GET', 'cors', ORIGIN)).toBe('network-only');
      expect(classifySwRequest(new URL(`${ORIGIN}${path}`), 'GET', 'navigate', ORIGIN)).toBe('network-only');
    }
    expect(classifySwRequest(new URL('https://xyz.supabase.co/auth/v1/token'), 'POST', 'cors', ORIGIN)).toBe('network-only');
    expect(classifySwRequest(new URL(`${ORIGIN}/assets/app.js`), 'POST', 'cors', ORIGIN)).toBe('network-only');
  });

  it('uses static-cache-first for hashed assets and icons, navigation-network-first for app pages', () => {
    expect(classifySwRequest(new URL(`${ORIGIN}/assets/index-abc.js`), 'GET', 'no-cors', ORIGIN)).toBe('static-cache-first');
    expect(classifySwRequest(new URL(`${ORIGIN}/icons/icon-192.png`), 'GET', 'no-cors', ORIGIN)).toBe('static-cache-first');
    expect(classifySwRequest(new URL(`${ORIGIN}/calendar`), 'GET', 'navigate', ORIGIN)).toBe('navigation-network-first');
  });
});

describe('buildServiceWorkerSource', () => {
  it('embeds precache URLs, cache version, and SKIP_WAITING listener', () => {
    const src = buildServiceWorkerSource(['/', '/offline.html'], 'v123');
    expect(src).toContain('jadwaloka-shell-v123');
    expect(src).toContain('/offline.html');
    expect(src).toContain('SKIP_WAITING');
    expect(src).toContain('/share-target');
  });

  it('strips redirected flag from precached/offline navigation responses and prefers "/" shell', () => {
    const src = buildServiceWorkerSource(['/', '/offline.html'], 'v123');
    expect(src).toContain("cache.match('/')");
    expect(src).toContain('response.redirected');
  });
});
