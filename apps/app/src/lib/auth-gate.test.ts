import { describe, expect, it } from 'bun:test';
import { getPostAuthTarget, performPasswordSignIn, publicOnlyDecision, sanitizeNextUrl, websiteOrigins } from './auth-gate';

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

describe('performPasswordSignIn redirect preservation', () => {
  it('preserves ?redirect=/oauth/authorize?req=abc even when onAuthStateChange navigates before signInWithPassword resolves', async () => {
    let currentLocation = '/signin?redirect=%2Foauth%2Fauthorize%3Freq%3Dabc';
    let currentSearch = '?redirect=%2Foauth%2Fauthorize%3Freq%3Dabc';
    let mounted = true;
    const locations: string[] = [];

    const setLocation = (to: string) => {
      locations.push(to);
      currentLocation = to;
      const qIdx = to.indexOf('?');
      currentSearch = qIdx >= 0 ? to.slice(qIdx) : '';
    };

    await performPasswordSignIn({
      email: 'owner@postinger.id',
      password: 'secret',
      getSearch: () => currentSearch,
      signInWithPassword: async () => {
        // Simulate PublicOnlyRoute's onAuthStateChange firing before signInWithPassword resolves
        const target = getPostAuthTarget(currentSearch);
        setLocation(target);
        mounted = false;
        return { error: null };
      },
      isMounted: () => mounted,
      setLoading: () => {},
      setError: () => {},
      setLocation,
    });

    expect(currentLocation).toBe('/oauth/authorize?req=abc');
    expect(locations).toEqual(['/oauth/authorize?req=abc']);
  });

  it('navigates to captured target rather than / even if still mounted when search already changed', async () => {
    let currentLocation = '/signin?redirect=%2Foauth%2Fauthorize%3Freq%3Dabc';
    let currentSearch = '?redirect=%2Foauth%2Fauthorize%3Freq%3Dabc';
    const locations: string[] = [];

    const setLocation = (to: string) => {
      locations.push(to);
      currentLocation = to;
      const qIdx = to.indexOf('?');
      currentSearch = qIdx >= 0 ? to.slice(qIdx) : '';
    };

    await performPasswordSignIn({
      email: 'owner@postinger.id',
      password: 'secret',
      getSearch: () => currentSearch,
      signInWithPassword: async () => {
        const target = getPostAuthTarget(currentSearch);
        setLocation(target);
        return { error: null };
      },
      isMounted: () => true,
      setLoading: () => {},
      setError: () => {},
      setLocation,
    });

    expect(currentLocation).toBe('/oauth/authorize?req=abc');
    expect(locations).toEqual(['/oauth/authorize?req=abc', '/oauth/authorize?req=abc']);
  });
});
