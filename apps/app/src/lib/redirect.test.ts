import { describe, expect, it } from 'bun:test';
import { sanitizeRelativeRedirect } from './redirect';

describe('sanitizeRelativeRedirect', () => {
  it('allows safe relative paths with query strings', () => {
    expect(sanitizeRelativeRedirect('/oauth/authorize?req=abc')).toBe('/oauth/authorize?req=abc');
    expect(sanitizeRelativeRedirect('/settings')).toBe('/settings');
    expect(sanitizeRelativeRedirect('/')).toBe('/');
  });

  it('rejects protocol-relative, absolute URLs, backslash-prefixed, empty, null, and control chars', () => {
    expect(sanitizeRelativeRedirect('//evil.com')).toBe('/');
    expect(sanitizeRelativeRedirect('https://evil.com')).toBe('/');
    expect(sanitizeRelativeRedirect('http://evil.com/path')).toBe('/');
    expect(sanitizeRelativeRedirect('/\\evil.com')).toBe('/');
    expect(sanitizeRelativeRedirect(null)).toBe('/');
    expect(sanitizeRelativeRedirect('')).toBe('/');
    expect(sanitizeRelativeRedirect('/oauth/authorize\nLocation: https://evil.com')).toBe('/');
    expect(sanitizeRelativeRedirect('/oauth/authorize\x00')).toBe('/');
    expect(sanitizeRelativeRedirect('oauth/authorize')).toBe('/');
  });
});
