export type SwRouteStrategy =
  | 'share-target'
  | 'network-only'
  | 'static-cache-first'
  | 'navigation-network-first';

export const NETWORK_ONLY_PREFIXES = [
  '/v1/',
  '/auth/callback',
  '/oauth/authorize',
  '/session-bridge',
  '/signout',
  '/sw.js',
];

export const STATIC_PREFIXES = ['/assets/', '/icons/'];
export const STATIC_EXACT = ['/favicon.svg', '/manifest.webmanifest', '/offline.html'];
const STATIC_EXACT_SET = new Set(STATIC_EXACT);

/**
 * Classifies an incoming fetch request for the Postinger Service Worker.
 * Auth, OAuth, API, and cross-origin requests are strictly network-only.
 */
export function classifySwRequest(
  url: URL,
  method: string,
  mode: string,
  sameOrigin: string,
): SwRouteStrategy {
  if (url.origin === sameOrigin && url.pathname === '/share-target' && method.toUpperCase() === 'POST') {
    return 'share-target';
  }

  if (url.origin !== sameOrigin || method.toUpperCase() !== 'GET') {
    return 'network-only';
  }

  if (NETWORK_ONLY_PREFIXES.some((prefix) => url.pathname === prefix || url.pathname.startsWith(prefix))) {
    return 'network-only';
  }

  if (
    STATIC_PREFIXES.some((prefix) => url.pathname.startsWith(prefix)) ||
    STATIC_EXACT_SET.has(url.pathname)
  ) {
    return 'static-cache-first';
  }

  if (mode === 'navigate') {
    return 'navigation-network-first';
  }

  return 'network-only';
}
