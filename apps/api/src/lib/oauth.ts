// OAuth provider helpers for jadwaloka.id social publishing.
//
// Stable error contract: provider failures throw `OAuthProviderError` with a stable `code`.
// Provider payloads are never forwarded in error messages and never attached to the error.
import type { Platform } from '@jadwaloka/db';

export type { Platform };

export const META_GRAPH_VERSION = 'v27.0';
export const META_GRAPH_API = `https://graph.facebook.com/${META_GRAPH_VERSION}`;

export const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
export const YOUTUBE_CHANNELS_ENDPOINT = 'https://www.googleapis.com/youtube/v3/channels';

export const META_OAUTH_ENDPOINT = `https://www.facebook.com/${META_GRAPH_VERSION}/dialog/oauth`;
export const META_TOKEN_ENDPOINT = `${META_GRAPH_API}/oauth/access_token`;
export const META_ME_ENDPOINT = `${META_GRAPH_API}/me`;
export const META_ME_ACCOUNTS_ENDPOINT = `${META_GRAPH_API}/me/accounts`;

export const TIKTOK_AUTHORIZE_ENDPOINT = 'https://www.tiktok.com/v2/auth/authorize/';
export const TIKTOK_TOKEN_ENDPOINT = 'https://open.tiktokapis.com/v2/oauth/token/';
export const TIKTOK_USER_INFO_ENDPOINT = 'https://open.tiktokapis.com/v2/user/info/';

export const THREADS_AUTH_ENDPOINT = 'https://threads.net/oauth/authorize';
export const THREADS_TOKEN_ENDPOINT = 'https://graph.threads.net/oauth/access_token';
export const THREADS_GRAPH_ENDPOINT = 'https://graph.threads.net/v1.0';
export const THREADS_LONG_LIVED_ENDPOINT = 'https://graph.threads.net/access_token';
export const THREADS_REFRESH_ENDPOINT = 'https://graph.threads.net/refresh_access_token';

export const PINTEREST_AUTH_ENDPOINT = 'https://www.pinterest.com/oauth/';
export const PINTEREST_TOKEN_ENDPOINT = 'https://api.pinterest.com/v5/oauth/token';
export const PINTEREST_API_ENDPOINT = 'https://api.pinterest.com/v5';

export const GOOGLE_YOUTUBE_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
] as const;

export const META_FACEBOOK_SCOPES = [
  'pages_show_list',
  'pages_manage_posts',
  'pages_read_engagement',
] as const;

export const TIKTOK_SCOPES = ['user.info.basic', 'video.publish', 'video.upload', 'video.list'] as const;

export const THREADS_SCOPES = [
  'threads_basic',
  'threads_content_publish',
  'threads_manage_insights',
] as const;

export const PINTEREST_SCOPES = [
  'boards:read',
  'pins:read',
  'pins:write',
  'user_accounts:read',
] as const;

export const META_ACCOUNTS_FIELDS =
  'id,name,access_token,picture,instagram_business_account{id,username,profile_picture_url}';

export const META_IG_ACCOUNTS_ENDPOINT = `${META_GRAPH_API}/me/assigned_instagram_accounts`;
export const META_IG_ACCOUNTS_FIELDS = 'id,username,profile_picture_url';

export const TIKTOK_USER_INFO_FIELDS = 'open_id,union_id,avatar_url,display_name';

export const THREADS_PROFILE_FIELDS = 'id,username,threads_profile_picture_url';

/** Env keys needed to talk to OAuth providers. */
export interface OAuthProviderEnv {
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  META_APP_ID?: string;
  META_APP_SECRET?: string;
  META_FACEBOOK_LOGIN_CONFIG_ID?: string;
  META_INSTAGRAM_LOGIN_CONFIG_ID?: string;
  TIKTOK_CLIENT_KEY?: string;
  TIKTOK_CLIENT_SECRET?: string;
  THREADS_APP_ID?: string;
  THREADS_APP_SECRET?: string;
  PINTEREST_APP_ID?: string;
  PINTEREST_APP_SECRET?: string;
}

export interface OAuthTokens {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null; // ISO 8601 or null if long-lived
}

export interface OAuthAccountCandidate {
  platformAccountId: string;
  accountName: string;
  avatarUrl: string | null;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
}

export type OAuthProviderErrorCode =
  | 'oauth_exchange_failed'
  | 'oauth_refresh_failed'
  | 'oauth_invalid_grant'
  | 'invalid_platform'
  | 'no_refresh_token';

export class OAuthProviderError extends Error {
  readonly name = 'OAuthProviderError';
  readonly code: OAuthProviderErrorCode;
  readonly status: number | null;

  constructor(code: OAuthProviderErrorCode, message: string, status?: number | null) {
    super(message);
    this.code = code;
    this.status = status ?? null;
  }
}

// ---------------------------------------------------------------------------
// Minimal synchronous SHA-256 (RFC 6234) so buildOAuthUrl stays synchronous.
// ---------------------------------------------------------------------------

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

function sha256(data: Uint8Array): Uint8Array {
  const bitLen = data.length * 8;
  const paddedLen = (((data.length + 1 + 8) + 63) >> 6) << 6;
  const buf = new Uint8Array(paddedLen);
  buf.set(data);
  buf[data.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000));
  view.setUint32(paddedLen - 4, bitLen >>> 0);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0);
  outView.setUint32(4, h1);
  outView.setUint32(8, h2);
  outView.setUint32(12, h3);
  outView.setUint32(16, h4);
  outView.setUint32(20, h5);
  outView.setUint32(24, h6);
  outView.setUint32(28, h7);
  return out;
}

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// ---------------------------------------------------------------------------
// PKCE (RFC 7636)
// ---------------------------------------------------------------------------

/** Random 32-byte verifier, base64url-encoded (43 chars). */
export function generateCodeVerifier(): string {
  return base64UrlEncodeBytes(crypto.getRandomValues(new Uint8Array(32)));
}

/** S256 challenge: base64url(SHA-256(verifier)). */
export async function codeChallengeS256(verifier: string): Promise<string> {
  return codeChallengeS256Sync(verifier);
}

// Synchronous S256 for callers that must stay sync (e.g. buildOAuthUrl).
function codeChallengeS256Sync(verifier: string): string {
  return base64UrlEncodeBytes(sha256(new TextEncoder().encode(verifier)));
}

// ---------------------------------------------------------------------------
// Authorization URLs
// ---------------------------------------------------------------------------

export function buildOAuthUrl(
  platform: Platform,
  state: string,
  env: OAuthProviderEnv,
  redirectUri: string,
  codeVerifier?: string
): string {
  const params = new URLSearchParams();
  params.set('state', state);
  params.set('redirect_uri', redirectUri);
  params.set('response_type', 'code');

  switch (platform) {
    case 'youtube': {
      params.set('client_id', env.GOOGLE_CLIENT_ID ?? '');
      params.set('scope', GOOGLE_YOUTUBE_SCOPES.join(' '));
      params.set('access_type', 'offline');
      params.set('prompt', 'consent');
      return `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`;
    }
    case 'facebook': {
      // Optional FB Login for Business config. When set, the config owns permissions/assets;
      // otherwise fall back to the legacy Page OAuth scope flow.
      const facebookConfigId = env.META_FACEBOOK_LOGIN_CONFIG_ID;
      params.set('client_id', env.META_APP_ID ?? '');
      if (facebookConfigId) {
        params.set('config_id', facebookConfigId);
      } else {
        params.set('scope', META_FACEBOOK_SCOPES.join(','));
      }
      return `${META_OAUTH_ENDPOINT}?${params.toString()}`;
    }
    case 'instagram': {
      // Unified Login (FB Login for Business config). Config owns permissions/assets.
      const configId = env.META_INSTAGRAM_LOGIN_CONFIG_ID;
      if (!configId) throw new Error('META_INSTAGRAM_LOGIN_CONFIG_ID is not configured');
      params.set('client_id', env.META_APP_ID ?? '');
      params.set('config_id', configId);
      return `${META_OAUTH_ENDPOINT}?${params.toString()}`;
    }
    case 'tiktok': {
      params.set('client_key', env.TIKTOK_CLIENT_KEY ?? '');
      params.set('scope', TIKTOK_SCOPES.join(','));
      if (codeVerifier) {
        params.set('code_challenge_method', 'S256');
        params.set('code_challenge', codeChallengeS256Sync(codeVerifier));
      }
      return `${TIKTOK_AUTHORIZE_ENDPOINT}?${params.toString()}`;
    }
    case 'threads': {
      params.set('client_id', env.THREADS_APP_ID ?? '');
      params.set('scope', THREADS_SCOPES.join(','));
      return `${THREADS_AUTH_ENDPOINT}?${params.toString()}`;
    }
    case 'pinterest': {
      params.set('client_id', env.PINTEREST_APP_ID ?? '');
      params.set('scope', PINTEREST_SCOPES.join(','));
      return `${PINTEREST_AUTH_ENDPOINT}?${params.toString()}`;
    }
    default:
      throw new OAuthProviderError('invalid_platform', 'Unknown platform');
  }
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function readJsonBody(res: Response): Promise<unknown> {
  const text = await res.text().catch(() => '');
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function fetchOrThrow(url: string, init: RequestInit, errorCode: OAuthProviderErrorCode): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw new OAuthProviderError(errorCode, 'OAuth provider request failed', null);
  }
}

function providerErrorCode(body: unknown): string | number | null {
  if (!isRecord(body)) return null;
  const err = body.error;
  if (typeof err === 'string' && err.length > 0) return err;
  if (isRecord(err)) {
    if (typeof err.code === 'string' || typeof err.code === 'number') return err.code;
  }
  if (typeof body.error_code === 'string' || typeof body.error_code === 'number') return body.error_code;
  if (typeof body.code === 'string' || typeof body.code === 'number') return body.code;
  return null;
}

const INVALID_GRANT_CODES = new Set<string | number>([
  'invalid_grant',
  'invalid_token',
  'access_token_invalid',
  'refresh_token_invalid',
  190,
  '190',
]);

function isInvalidGrant(code: string | number | null): boolean {
  return code !== null && INVALID_GRANT_CODES.has(code);
}

function providerError(
  errorCode: OAuthProviderErrorCode,
  status: number | null,
  body: unknown
): OAuthProviderError {
  // Provider payloads are inspected only to classify; never attached or forwarded.
  const pc = providerErrorCode(body);
  const stable = isInvalidGrant(pc)
    ? 'oauth_invalid_grant'
    : errorCode;
  return new OAuthProviderError(stable, 'OAuth provider request failed', status);
}

function hasProviderError(body: unknown): boolean {
  if (!isRecord(body)) return false;
  if (body.error === undefined || body.error === null) return false;
  // TikTok reports success as error.code === 'ok'.
  if (isRecord(body.error) && body.error.code === 'ok') return false;
  if (body.error === 'ok') return false;
  return true;
}

function requireAccessToken(body: unknown, errorCode: OAuthProviderErrorCode, status: number | null): string {
  if (!isRecord(body) || typeof body.access_token !== 'string' || body.access_token.length === 0) {
    throw new OAuthProviderError(errorCode, 'OAuth provider returned an invalid token response', status);
  }
  return body.access_token;
}

function expiresAtFrom(expiresIn: unknown): string | null {
  const seconds =
    typeof expiresIn === 'number'
      ? expiresIn
      : typeof expiresIn === 'string' && expiresIn.trim() !== ''
        ? Number(expiresIn)
        : Number.NaN;
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return new Date(Date.now() + seconds * 1000).toISOString();
}

function readString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

async function postForm(
  url: string,
  params: Record<string, string>,
  errorCode: OAuthProviderErrorCode
): Promise<unknown> {
  const res = await fetchOrThrow(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
    },
    errorCode
  );
  const body = await readJsonBody(res);
  if (!res.ok) throw providerError(errorCode, res.status, body);
  if (hasProviderError(body)) throw providerError(errorCode, res.status, body);
  return body;
}

async function postFormBasicAuth(
  url: string,
  clientId: string,
  clientSecret: string,
  params: Record<string, string>,
  errorCode: OAuthProviderErrorCode
): Promise<unknown> {
  const basic = btoa(`${clientId}:${clientSecret}`);
  const res = await fetchOrThrow(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Basic ${basic}`,
      },
      body: new URLSearchParams(params).toString(),
    },
    errorCode
  );
  const body = await readJsonBody(res);
  if (!res.ok) throw providerError(errorCode, res.status, body);
  if (hasProviderError(body)) throw providerError(errorCode, res.status, body);
  return body;
}

async function getJson(url: string, headers: Record<string, string>, errorCode: OAuthProviderErrorCode): Promise<unknown> {
  const res = await fetchOrThrow(url, { method: 'GET', headers }, errorCode);
  const body = await readJsonBody(res);
  if (!res.ok) throw providerError(errorCode, res.status, body);
  if (hasProviderError(body)) throw providerError(errorCode, res.status, body);
  return body;
}

// ---------------------------------------------------------------------------
// Code exchange
// ---------------------------------------------------------------------------

export async function exchangeOAuthCode(
  platform: Platform,
  code: string,
  env: OAuthProviderEnv,
  redirectUri: string,
  codeVerifier?: string
): Promise<OAuthTokens> {
  switch (platform) {
    case 'youtube': {
      const body = await postForm(
        GOOGLE_TOKEN_ENDPOINT,
        {
          grant_type: 'authorization_code',
          client_id: env.GOOGLE_CLIENT_ID ?? '',
          client_secret: env.GOOGLE_CLIENT_SECRET ?? '',
          code,
          redirect_uri: redirectUri,
        },
        'oauth_exchange_failed'
      );
      const accessToken = requireAccessToken(body, 'oauth_exchange_failed', null);
      const b = body as Record<string, unknown>;
      return {
        accessToken,
        refreshToken: readString(b.refresh_token),
        expiresAt: expiresAtFrom(b.expires_in),
      };
    }
    case 'instagram':
    case 'facebook': {
      // Step 1: exchange code for a short-lived user token.
      const shortBody = await getJson(
        metaTokenUrl({
          client_id: env.META_APP_ID ?? '',
          client_secret: env.META_APP_SECRET ?? '',
          redirect_uri: redirectUri,
          code,
        }),
        {},
        'oauth_exchange_failed'
      );
      const shortToken = requireAccessToken(shortBody, 'oauth_exchange_failed', null);

      // Step 2: upgrade to a long-lived user token (~60 days). Page tokens derived
      // from it are long-lived; expiresAt is null downstream.
      const longBody = await getJson(
        metaTokenUrl({
          grant_type: 'fb_exchange_token',
          client_id: env.META_APP_ID ?? '',
          client_secret: env.META_APP_SECRET ?? '',
          fb_exchange_token: shortToken,
        }),
        {},
        'oauth_exchange_failed'
      );
      const longToken = requireAccessToken(longBody, 'oauth_exchange_failed', null);
      return { accessToken: longToken, refreshToken: null, expiresAt: null };
    }
    case 'tiktok': {
      const params: Record<string, string> = {
        client_key: env.TIKTOK_CLIENT_KEY ?? '',
        client_secret: env.TIKTOK_CLIENT_SECRET ?? '',
        code,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
      };
      if (codeVerifier) params.code_verifier = codeVerifier;
      const body = await postForm(TIKTOK_TOKEN_ENDPOINT, params, 'oauth_exchange_failed');
      const accessToken = requireAccessToken(body, 'oauth_exchange_failed', null);
      const b = body as Record<string, unknown>;
      return {
        accessToken,
        refreshToken: readString(b.refresh_token),
        expiresAt: expiresAtFrom(b.expires_in),
      };
    }
    case 'threads': {
      const shortBody = await postForm(
        THREADS_TOKEN_ENDPOINT,
        {
          client_id: env.THREADS_APP_ID ?? '',
          client_secret: env.THREADS_APP_SECRET ?? '',
          grant_type: 'authorization_code',
          redirect_uri: redirectUri,
          code,
        },
        'oauth_exchange_failed'
      );
      const shortToken = requireAccessToken(shortBody, 'oauth_exchange_failed', null);
      // Exchange for long-lived token (60 days).
      const longParams = new URLSearchParams({
        grant_type: 'th_exchange_token',
        client_secret: env.THREADS_APP_SECRET ?? '',
        access_token: shortToken,
      });
      const longBody = await getJson(`${THREADS_LONG_LIVED_ENDPOINT}?${longParams.toString()}`, {}, 'oauth_exchange_failed');
      const longToken = requireAccessToken(longBody, 'oauth_exchange_failed', null);
      const b = longBody as Record<string, unknown>;
      return {
        accessToken: longToken,
        refreshToken: longToken, // Threads refresh uses the long-lived token itself.
        expiresAt: expiresAtFrom(b.expires_in),
      };
    }
    case 'pinterest': {
      const body = await postFormBasicAuth(
        PINTEREST_TOKEN_ENDPOINT,
        env.PINTEREST_APP_ID ?? '',
        env.PINTEREST_APP_SECRET ?? '',
        { grant_type: 'authorization_code', code, redirect_uri: redirectUri },
        'oauth_exchange_failed'
      );
      const accessToken = requireAccessToken(body, 'oauth_exchange_failed', null);
      const b = body as Record<string, unknown>;
      return {
        accessToken,
        refreshToken: readString(b.refresh_token),
        expiresAt: expiresAtFrom(b.expires_in),
      };
    }
    default:
      throw new OAuthProviderError('invalid_platform', 'Unknown platform');
  }
}

function metaTokenUrl(params: Record<string, string>): string {
  return `${META_TOKEN_ENDPOINT}?${new URLSearchParams(params).toString()}`;
}

// ---------------------------------------------------------------------------
// Refresh
// ---------------------------------------------------------------------------

export async function refreshOAuthToken(
  platform: Platform,
  refreshToken: string | null,
  env: OAuthProviderEnv
): Promise<OAuthTokens> {
  if (!refreshToken) {
    throw new OAuthProviderError('no_refresh_token', 'no_refresh_token', null);
  }

  switch (platform) {
    case 'youtube': {
      const body = await postForm(
        GOOGLE_TOKEN_ENDPOINT,
        {
          grant_type: 'refresh_token',
          client_id: env.GOOGLE_CLIENT_ID ?? '',
          client_secret: env.GOOGLE_CLIENT_SECRET ?? '',
          refresh_token: refreshToken,
        },
        'oauth_refresh_failed'
      );
      const accessToken = requireAccessToken(body, 'oauth_refresh_failed', null);
      const b = body as Record<string, unknown>;
      return {
        accessToken,
        // Google only returns a new refresh token occasionally; keep the stored one.
        refreshToken: readString(b.refresh_token) ?? refreshToken,
        expiresAt: expiresAtFrom(b.expires_in),
      };
    }
    case 'tiktok': {
      const body = await postForm(
        TIKTOK_TOKEN_ENDPOINT,
        {
          client_key: env.TIKTOK_CLIENT_KEY ?? '',
          client_secret: env.TIKTOK_CLIENT_SECRET ?? '',
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
        },
        'oauth_refresh_failed'
      );
      const accessToken = requireAccessToken(body, 'oauth_refresh_failed', null);
      const b = body as Record<string, unknown>;
      return {
        accessToken,
        refreshToken: readString(b.refresh_token) ?? refreshToken,
        expiresAt: expiresAtFrom(b.expires_in),
      };
    }
    case 'instagram':
    case 'facebook':
      // Meta Page tokens are long-lived; no refresh token. On 190 -> mark account expired.
      throw new OAuthProviderError('oauth_refresh_failed', 'Meta platforms have no refresh token', null);
    case 'threads': {
      // Threads long-lived tokens are refreshed using the token itself.
      const token = refreshToken;
      const params = new URLSearchParams({ grant_type: 'th_refresh_token', access_token: token });
      const body = await getJson(`${THREADS_REFRESH_ENDPOINT}?${params.toString()}`, {}, 'oauth_refresh_failed');
      const accessToken = requireAccessToken(body, 'oauth_refresh_failed', null);
      const b = body as Record<string, unknown>;
      return {
        accessToken,
        refreshToken: accessToken,
        expiresAt: expiresAtFrom(b.expires_in),
      };
    }
    case 'pinterest': {
      const body = await postFormBasicAuth(
        PINTEREST_TOKEN_ENDPOINT,
        env.PINTEREST_APP_ID ?? '',
        env.PINTEREST_APP_SECRET ?? '',
        { grant_type: 'refresh_token', refresh_token: refreshToken },
        'oauth_refresh_failed'
      );
      const accessToken = requireAccessToken(body, 'oauth_refresh_failed', null);
      const b = body as Record<string, unknown>;
      return {
        accessToken,
        refreshToken: readString(b.refresh_token) ?? refreshToken,
        expiresAt: expiresAtFrom(b.expires_in),
      };
    }
    default:
      throw new OAuthProviderError('invalid_platform', 'Unknown platform');
  }
}

// ---------------------------------------------------------------------------
// Account discovery
// ---------------------------------------------------------------------------

export async function discoverAccounts(
  platform: Platform,
  tokens: OAuthTokens,
  env: OAuthProviderEnv
): Promise<OAuthAccountCandidate[]> {
  void env; // no provider calls need extra env keys here; kept for interface symmetry
  const authHeader = { Authorization: `Bearer ${tokens.accessToken}` };

  switch (platform) {
    case 'youtube': {
      const params = new URLSearchParams({ part: 'snippet', mine: 'true' });
      const body = await getJson(`${YOUTUBE_CHANNELS_ENDPOINT}?${params.toString()}`, authHeader, 'oauth_exchange_failed');
      const items = isRecord(body) && Array.isArray(body.items) ? body.items : [];
      return items
        .filter(isRecord)
        .map((item) => {
          const snippet = isRecord(item.snippet) ? item.snippet : {};
          return {
            platformAccountId: readString(item.id) ?? '',
            accountName: readString(snippet.title) ?? '',
            avatarUrl: readThumbnailUrl(snippet.thumbnails),
            accessToken: tokens.accessToken,
            refreshToken: tokens.refreshToken,
            expiresAt: tokens.expiresAt,
          };
        })
        .filter((c) => c.platformAccountId !== '');
    }
    case 'facebook': {
      const params = new URLSearchParams({ fields: META_ACCOUNTS_FIELDS });
      const body = await getJson(`${META_ME_ACCOUNTS_ENDPOINT}?${params.toString()}`, authHeader, 'oauth_exchange_failed');
      const pages = isRecord(body) && Array.isArray(body.data) ? body.data : [];
      const candidates: OAuthAccountCandidate[] = [];

      for (const page of pages) {
        if (!isRecord(page)) continue;
        const pageId = readString(page.id);
        const pageToken = readString(page.access_token);
        // A page without id or usable page token can never publish -> never return it.
        if (!pageId || !pageToken) continue;
        candidates.push({
          platformAccountId: pageId,
          accountName: readString(page.name) ?? '',
          avatarUrl: readPictureUrl(page.picture),
          accessToken: pageToken,
          refreshToken: null,
          expiresAt: null, // page token from a long-lived user token is long-lived
        });
      }
      return candidates;
    }
    case 'instagram': {
      // Unified Login: assets are assigned to the business integration, not discovered via Pages.
      const params = new URLSearchParams({ fields: META_IG_ACCOUNTS_FIELDS });
      const body = await getJson(`${META_IG_ACCOUNTS_ENDPOINT}?${params.toString()}`, authHeader, 'oauth_exchange_failed');
      const accounts = isRecord(body) && Array.isArray(body.data) ? body.data : [];
      return accounts
        .filter(isRecord)
        .map((account) => ({
          platformAccountId: readString(account.id) ?? '',
          accountName: readString(account.username) ?? '',
          avatarUrl: readString(account.profile_picture_url),
          accessToken: tokens.accessToken, // Business Integration System User Access Token
          refreshToken: null,
          expiresAt: null,
        }))
        .filter((c) => c.platformAccountId !== '');
    }
    case 'tiktok': {
      const params = new URLSearchParams({ fields: TIKTOK_USER_INFO_FIELDS });
      const body = await getJson(`${TIKTOK_USER_INFO_ENDPOINT}?${params.toString()}`, authHeader, 'oauth_exchange_failed');
      const data = isRecord(body) && isRecord(body.data) ? body.data : {};
      const user = isRecord(data.user) ? data.user : data;
      const openId = readString(user.open_id) ?? readString(user.union_id);
      if (!openId) return [];
      return [
        {
          platformAccountId: openId,
          accountName: readString(user.display_name) ?? '',
          avatarUrl: readString(user.avatar_url),
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
          expiresAt: tokens.expiresAt,
        },
      ];
    }
    case 'threads': {
      const params = new URLSearchParams({
        fields: THREADS_PROFILE_FIELDS,
        access_token: tokens.accessToken,
      });
      const body = await getJson(`${THREADS_GRAPH_ENDPOINT}/me?${params.toString()}`, {}, 'oauth_exchange_failed');
      const b = isRecord(body) ? body : {};
      const id = readString(b.id);
      if (!id) return [];
      return [
        {
          platformAccountId: id,
          accountName: readString(b.username) ?? '',
          avatarUrl: readString(b.threads_profile_picture_url),
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
          expiresAt: tokens.expiresAt,
        },
      ];
    }
    case 'pinterest': {
      const body = await getJson(`${PINTEREST_API_ENDPOINT}/user_account`, authHeader, 'oauth_exchange_failed');
      const b = isRecord(body) ? body : {};
      const username = readString(b.username);
      const id = readString(b.id) ?? username;
      if (!id) return [];
      const avatar = readString(b.profile_image) ?? readPinterestProfileImage(b.profile_image);
      return [
        {
          platformAccountId: id,
          accountName: username ?? id,
          avatarUrl: avatar,
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
          expiresAt: tokens.expiresAt,
        },
      ];
    }
    default:
      throw new OAuthProviderError('invalid_platform', 'Unknown platform');
  }
}

function readPictureUrl(picture: unknown): string | null {
  if (!isRecord(picture)) return readString(picture);
  if (readString(picture.url)) return readString(picture.url);
  const data = isRecord(picture.data) ? picture.data : null;
  return data ? readString(data.url) : null;
}

function readThumbnailUrl(thumbnails: unknown): string | null {
  if (!isRecord(thumbnails)) return null;
  for (const key of ['default', 'medium', 'high', 'standard', 'maxres']) {
    const t = thumbnails[key];
    if (isRecord(t) && readString(t.url)) return readString(t.url);
  }
  return null;
}

function readPinterestProfileImage(value: unknown): string | null {
  if (typeof value === 'string' && value.length > 0) return value;
  if (!isRecord(value)) return null;
  // Pinterest may return sizes map; pick any string URL.
  for (const v of Object.values(value)) {
    if (typeof v === 'string' && v.startsWith('http')) return v;
    if (isRecord(v) && typeof v.url === 'string') return v.url;
  }
  return null;
}

export interface PinterestBoard {
  id: string;
  name: string;
}

export interface MetaDiscoveryDiagnostics {
  userIdPresent: boolean;
  permissions: Array<{ permission: string; status: string }>;
  granularScopes: Array<{ scope: string; targetIdsCount: number }>;
  candidatesReturned: number;
  candidatesUsable: number;
  candidatesMissingId: number;
  candidatesMissingToken: number;
}

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string' && v.length > 0);
}

/**
 * Sanitized diagnostics for Meta account discovery. NEVER returns or logs tokens.
 * Used to explain no_accounts / missing Page assets without exposing secrets.
 */
export async function diagnoseMetaAccountDiscovery(
  platform: 'facebook' | 'instagram',
  tokens: OAuthTokens,
  env: OAuthProviderEnv
): Promise<MetaDiscoveryDiagnostics> {
  const authHeader = { Authorization: `Bearer ${tokens.accessToken}` };
  const diagnostics: MetaDiscoveryDiagnostics = {
    userIdPresent: false,
    permissions: [],
    granularScopes: [],
    candidatesReturned: 0,
    candidatesUsable: 0,
    candidatesMissingId: 0,
    candidatesMissingToken: 0,
  };

  try {
    const me = await getJson(`${META_ME_ENDPOINT}?fields=id`, authHeader, 'oauth_exchange_failed');
    diagnostics.userIdPresent = isRecord(me) && typeof me.id === 'string' && me.id.length > 0;
  } catch {
    // keep partial diagnostics
  }

  try {
    const perms = await getJson(`${META_ME_ENDPOINT}/permissions`, authHeader, 'oauth_exchange_failed');
    const data = isRecord(perms) && Array.isArray(perms.data) ? perms.data : [];
    diagnostics.permissions = data
      .filter(isRecord)
      .map((p) => ({
        permission: readString(p.permission) ?? '',
        status: readString(p.status) ?? '',
      }))
      .filter((p) => p.permission.length > 0);
  } catch {
    // keep partial diagnostics
  }

  // debug_token provides granular scopes (selected page/IG assets) when available.
  if (env.META_APP_ID && env.META_APP_SECRET) {
    try {
      const appAccessToken = `${env.META_APP_ID}|${env.META_APP_SECRET}`;
      const params = new URLSearchParams({
        input_token: tokens.accessToken,
        access_token: appAccessToken,
      });
      const debug = await getJson(`${META_GRAPH_API}/debug_token?${params.toString()}`, {}, 'oauth_exchange_failed');
      const data = isRecord(debug) && isRecord(debug.data) ? debug.data : null;
      const granular = data && Array.isArray(data.granular_scopes) ? data.granular_scopes : [];
      diagnostics.granularScopes = granular
        .filter(isRecord)
        .map((g) => ({
          scope: readString(g.scope) ?? '',
          targetIdsCount: readStringArray(g.target_ids).length,
        }))
        .filter((g) => g.scope.length > 0);
    } catch {
      // keep partial diagnostics
    }
  }

  try {
    if (platform === 'facebook') {
      const params = new URLSearchParams({ fields: META_ACCOUNTS_FIELDS });
      const body = await getJson(`${META_ME_ACCOUNTS_ENDPOINT}?${params.toString()}`, authHeader, 'oauth_exchange_failed');
      const pages = isRecord(body) && Array.isArray(body.data) ? body.data : [];
      diagnostics.candidatesReturned = pages.length;
      for (const page of pages) {
        if (!isRecord(page)) continue;
        const hasId = typeof page.id === 'string' && page.id.length > 0;
        const hasToken = typeof page.access_token === 'string' && page.access_token.length > 0;
        if (!hasId) diagnostics.candidatesMissingId += 1;
        if (!hasToken) diagnostics.candidatesMissingToken += 1;
        if (hasId && hasToken) diagnostics.candidatesUsable += 1;
      }
    } else {
      const params = new URLSearchParams({ fields: META_IG_ACCOUNTS_FIELDS });
      const body = await getJson(`${META_IG_ACCOUNTS_ENDPOINT}?${params.toString()}`, authHeader, 'oauth_exchange_failed');
      const accounts = isRecord(body) && Array.isArray(body.data) ? body.data : [];
      diagnostics.candidatesReturned = accounts.length;
      for (const account of accounts) {
        if (!isRecord(account)) continue;
        const hasId = typeof account.id === 'string' && account.id.length > 0;
        if (!hasId) diagnostics.candidatesMissingId += 1;
        else diagnostics.candidatesUsable += 1;
      }
    }
  } catch {
    // keep partial diagnostics
  }

  return diagnostics;
}

export async function listPinterestBoards(accessToken: string): Promise<PinterestBoard[]> {
  const body = await getJson(`${PINTEREST_API_ENDPOINT}/boards?page_size=100`, { Authorization: `Bearer ${accessToken}` }, 'oauth_exchange_failed');
  const items = isRecord(body) && Array.isArray(body.items) ? body.items : [];
  return items
    .filter(isRecord)
    .map((b) => ({ id: readString(b.id) ?? '', name: readString(b.name) ?? '' }))
    .filter((b) => b.id !== '');
}
