import { describe, expect, it } from 'bun:test';
import { shouldReloadOnControllerChange, shouldShowInstallBanner } from './usePwaState';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('shouldShowInstallBanner', () => {
  it('hides when already standalone or recently dismissed (< 7 days)', () => {
    const now = 1_700_000_000_000;
    expect(shouldShowInstallBanner({ isStandalone: true, hasDeferredPrompt: true, isIosSafari: false, dismissedAt: null, now })).toBe(false);
    expect(shouldShowInstallBanner({ isStandalone: false, hasDeferredPrompt: true, isIosSafari: false, dismissedAt: now - 3 * DAY_MS, now })).toBe(false);
    expect(shouldShowInstallBanner({ isStandalone: false, hasDeferredPrompt: true, isIosSafari: false, dismissedAt: now - 8 * DAY_MS, now })).toBe(true);
    expect(shouldShowInstallBanner({ isStandalone: false, hasDeferredPrompt: false, isIosSafari: true, dismissedAt: null, now })).toBe(true);
  });
});

describe('shouldReloadOnControllerChange', () => {
  it('only reloads when a prior controller existed AND user requested the update in this tab', () => {
    expect(shouldReloadOnControllerChange({ hadController: false, updateRequested: false })).toBe(false);
    expect(shouldReloadOnControllerChange({ hadController: true, updateRequested: false })).toBe(false);
    expect(shouldReloadOnControllerChange({ hadController: false, updateRequested: true })).toBe(false);
    expect(shouldReloadOnControllerChange({ hadController: true, updateRequested: true })).toBe(true);
  });
});
