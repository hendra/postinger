export interface ExtensionAuthPayload {
  type: 'JADWALOKA_EXTENSION_AUTH';
  state: string;
  accessToken: string;
  refreshToken: string;
}

const RESTRICTED_HOST_CHECKS: ReadonlyArray<(parsed: URL) => boolean> = [
  (url) => url.hostname === 'chromewebstore.google.com',
  (url) => url.hostname === 'chrome.google.com' && url.pathname.startsWith('/webstore'),
  (url) => url.hostname === 'addons.mozilla.org',
  (url) => url.hostname === 'microsoftedge.microsoft.com' && url.pathname.startsWith('/addons'),
  (url) => url.hostname === 'addons.opera.com',
];

/**
 * Returns true if the URL is a browser internal page, local file, or extension store
 * where content/script injection is blocked by the browser.
 */
export function isRestrictedUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') {
    return true;
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return true;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return true;
  }

  return RESTRICTED_HOST_CHECKS.some((check) => check(parsed));
}

/**
 * Generates a cryptographically random URL-safe state nonce for the /extension-auth handoff.
 */
export function generateExtState(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Builds the /extension-auth URL with the one-time ext_state query parameter.
 */
export function buildExtensionAuthUrl(appBaseUrl: string, state: string): string {
  const normalizedBase = appBaseUrl.replace(/\/+$/, '');
  return `${normalizedBase}/extension-auth?ext_state=${encodeURIComponent(state)}`;
}

/**
 * Validates that an incoming auth handoff message matches the expected one-time state nonce
 * and carries non-empty access and refresh tokens.
 */
export function verifyAuthHandoff(
  expectedState: string | null | undefined,
  payload: unknown
): payload is ExtensionAuthPayload {
  if (typeof expectedState !== 'string' || expectedState.length === 0) {
    return false;
  }

  if (!payload || typeof payload !== 'object') {
    return false;
  }

  const candidate = payload as Record<string, unknown>;
  return (
    candidate.type === 'JADWALOKA_EXTENSION_AUTH' &&
    candidate.state === expectedState &&
    typeof candidate.accessToken === 'string' &&
    candidate.accessToken.length > 0 &&
    typeof candidate.refreshToken === 'string' &&
    candidate.refreshToken.length > 0
  );
}
