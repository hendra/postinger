import { describe, expect, it } from 'bun:test';
import {
  buildExtensionAuthUrl,
  generateExtState,
  isRestrictedUrl,
  verifyAuthHandoff,
} from './injection';

describe('injection & auth handoff guards', () => {
  it('identifies restricted browser and store URLs', () => {
    expect(isRestrictedUrl('chrome://settings')).toBe(true);
    expect(isRestrictedUrl('chrome-extension://abcdef/popup.html')).toBe(true);
    expect(isRestrictedUrl('about:debugging')).toBe(true);
    expect(isRestrictedUrl('moz-extension://1234-5678/popup.html')).toBe(true);
    expect(isRestrictedUrl('edge://settings')).toBe(true);
    expect(isRestrictedUrl('file:///etc/hosts')).toBe(true);
    expect(isRestrictedUrl('view-source:https://example.com')).toBe(true);
    expect(isRestrictedUrl('')).toBe(true);
    expect(isRestrictedUrl('https://chromewebstore.google.com/detail/abc')).toBe(true);
    expect(isRestrictedUrl('https://chrome.google.com/webstore/detail/abc')).toBe(true);
    expect(isRestrictedUrl('https://addons.mozilla.org/en-US/firefox/')).toBe(true);
    expect(isRestrictedUrl('https://microsoftedge.microsoft.com/addons/detail/abc')).toBe(true);
    expect(isRestrictedUrl('https://news.ycombinator.com/')).toBe(false);
    expect(isRestrictedUrl('http://localhost:3000/article')).toBe(false);
  });

  it('rejects auth handoff when state nonce does not match or payload is invalid', () => {
    expect(
      verifyAuthHandoff('expected-state', {
        type: 'POSTINGER_EXTENSION_AUTH',
        state: 'wrong-state',
        accessToken: 'at',
        refreshToken: 'rt',
      })
    ).toBe(false);

    expect(
      verifyAuthHandoff(null, {
        type: 'POSTINGER_EXTENSION_AUTH',
        state: 'expected-state',
        accessToken: 'at',
        refreshToken: 'rt',
      })
    ).toBe(false);

    expect(
      verifyAuthHandoff('expected-state', {
        type: 'OTHER_MESSAGE',
        state: 'expected-state',
        accessToken: 'at',
        refreshToken: 'rt',
      })
    ).toBe(false);

    expect(
      verifyAuthHandoff('expected-state', {
        type: 'POSTINGER_EXTENSION_AUTH',
        state: 'expected-state',
        accessToken: '',
        refreshToken: 'rt',
      })
    ).toBe(false);

    expect(
      verifyAuthHandoff('expected-state', {
        type: 'POSTINGER_EXTENSION_AUTH',
        state: 'expected-state',
        accessToken: 'at',
        refreshToken: 'rt',
      })
    ).toBe(true);
  });

  it('generates URL-safe ext_state and builds extension auth URL', () => {
    const state = generateExtState();
    expect(state).toMatch(/^[a-zA-Z0-9_-]{16,128}$/);

    const authUrl = buildExtensionAuthUrl('https://app.postinger.id/', state);
    expect(authUrl).toBe(`https://app.postinger.id/extension-auth?ext_state=${state}`);
  });
});
