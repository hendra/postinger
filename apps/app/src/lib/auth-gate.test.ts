import { describe, expect, it } from 'bun:test';
import { publicOnlyDecision, sanitizeNextUrl, websiteOrigins } from './auth-gate';

describe('publicOnlyDecision', () => {
  it('keeps a stable loading state while the session check is pending', () => {
    expect(publicOnlyDecision(true, true)).toBe('loading');
    expect(publicOnlyDecision(true, false)).toBe('loading');
  });

  it('redirects to the dashboard when a session exists', () => {
    expect(publicOnlyDecision(false, true)).toBe('redirect');
  });

  it('renders the auth form for anonymous visitors', () => {
    expect(publicOnlyDecision(false, false)).toBe('render');
  });
});

describe('websiteOrigins', () => {
  it('allows the www variant in production', () => {
    expect(websiteOrigins('https://postinger.id')).toEqual([
      'https://postinger.id',
      'https://www.postinger.id',
    ]);
  });

  it('keeps non-production environments to their configured origin', () => {
    expect(websiteOrigins('http://localhost:4321')).toEqual(['http://localhost:4321']);
    expect(websiteOrigins('https://postinger-website.example.workers.dev')).toEqual([
      'https://postinger-website.example.workers.dev',
    ]);
  });

  it('falls back to production when the configured value is unusable', () => {
    expect(websiteOrigins(undefined)).toEqual(['https://postinger.id', 'https://www.postinger.id']);
    expect(websiteOrigins('not a url')).toEqual(['https://postinger.id', 'https://www.postinger.id']);
  });
});

describe('sanitizeNextUrl', () => {
  const allowed = ['https://postinger.id', 'https://www.postinger.id'];
  const fallback = 'https://app.postinger.id/signin';

  it('keeps an allowlisted website target', () => {
    expect(sanitizeNextUrl('https://postinger.id/', fallback, allowed)).toBe('https://postinger.id/');
    expect(sanitizeNextUrl('https://www.postinger.id/harga', fallback, allowed)).toBe(
      'https://www.postinger.id/harga'
    );
  });

  it('rejects foreign origins, protocols and relative paths', () => {
    expect(sanitizeNextUrl('https://evil.example/', fallback, allowed)).toBe(fallback);
    expect(sanitizeNextUrl('javascript:alert(1)', fallback, allowed)).toBe(fallback);
    expect(sanitizeNextUrl('//evil.example/', fallback, allowed)).toBe(fallback);
    expect(sanitizeNextUrl('/settings', fallback, allowed)).toBe(fallback);
    expect(sanitizeNextUrl('', fallback, allowed)).toBe(fallback);
    expect(sanitizeNextUrl(null, fallback, allowed)).toBe(fallback);
  });

  it('rejects the same host on a different port', () => {
    expect(sanitizeNextUrl('https://postinger.id:8443/', fallback, allowed)).toBe(fallback);
  });
});
