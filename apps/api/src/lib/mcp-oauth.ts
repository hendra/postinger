import { AGENT_TOKEN_SCOPES, isValidScope, normalizeScopes } from './agent-tokens';
import { decryptToken, encryptToken } from './crypto';
import type { AgentTokenScope, Env } from '../types';

export const OAUTH_AUTH_REQ_PURPOSE = 'mcp_oauth_auth_req';
export const OAUTH_AUTH_REQ_TTL_MS = 10 * 60 * 1000;

export type OAuthAuthReqPayload = {
  purpose: typeof OAUTH_AUTH_REQ_PURPOSE;
  clientId: string;
  redirectUri: string;
  scopes: readonly AgentTokenScope[];
  codeChallenge: string;
  codeChallengeMethod: 'S256';
  state?: string;
  resource?: string;
  exp: number;
  nonce: string;
};

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomBase64Url(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

function base64UrlEncodeString(value: string): string {
  return btoa(value).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecodeString(value: string): string {
  let b64 = value.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4 !== 0) b64 += '=';
  return atob(b64);
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function generateOAuthClientId(): string {
  return `mcpc_${randomBase64Url(16)}`;
}

export function generateOAuthClientSecret(): string {
  return `mcps_${randomBase64Url(32)}`;
}

export function generateOAuthCode(): string {
  return `pst_oc_${randomBase64Url(32)}`;
}

export function generateOAuthAccessToken(): string {
  return `pst_oa_${randomBase64Url(32)}`;
}

export function generateOAuthRefreshToken(): string {
  return `pst_or_${randomBase64Url(32)}`;
}

export function isOAuthAccessTokenFormat(raw: string): boolean {
  return /^pst_oa_[A-Za-z0-9_-]{32,}$/.test(raw);
}

export function isValidRedirectUri(uri: string): boolean {
  if (typeof uri !== 'string' || uri.length === 0 || uri.includes('#')) {
    return false;
  }

  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }

  if (url.username || url.password) {
    return false;
  }

  const hostname = url.hostname.toLowerCase();
  const isIpv4Literal = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname);
  if (isIpv4Literal && hostname !== '127.0.0.1') {
    return false;
  }
  if (hostname.startsWith('[') && hostname !== '[::1]') {
    return false;
  }

  if (url.protocol === 'https:') {
    return true;
  }

  if (url.protocol === 'http:') {
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
  }

  return false;
}

export async function verifyPkceS256(verifier: string, challenge: string): Promise<boolean> {
  if (typeof verifier !== 'string' || !/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) {
    return false;
  }
  if (typeof challenge !== 'string' || !/^[A-Za-z0-9_-]+$/.test(challenge)) {
    return false;
  }

  const data = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const computed = bytesToBase64Url(new Uint8Array(digest));
  return constantTimeEqual(computed, challenge);
}

export async function encodeOAuthAuthReq(payload: OAuthAuthReqPayload, key: string): Promise<string> {
  if (!key) {
    throw new Error('TOKEN_ENCRYPTION_KEY is required');
  }
  const cipher = await encryptToken(JSON.stringify(payload), key);
  return base64UrlEncodeString(cipher);
}

export async function decodeOAuthAuthReq(
  token: string,
  key: string,
  now = Date.now()
): Promise<OAuthAuthReqPayload | null> {
  try {
    if (typeof token !== 'string' || token.length === 0) return null;
    if (typeof key !== 'string' || key.length === 0) return null;
    if (typeof now !== 'number' || !Number.isFinite(now)) return null;

    const cipher = base64UrlDecodeString(token);
    const plain = await decryptToken(cipher, key);

    let parsed: unknown;
    try {
      parsed = JSON.parse(plain);
    } catch {
      return null;
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const p = parsed as Record<string, unknown>;

    if (p.purpose !== OAUTH_AUTH_REQ_PURPOSE) return null;
    if (typeof p.clientId !== 'string' || p.clientId.length === 0) return null;
    if (typeof p.redirectUri !== 'string' || !isValidRedirectUri(p.redirectUri)) return null;

    const scopes = normalizeScopes(p.scopes);
    if (!scopes || scopes.some((s) => !isValidScope(s))) return null;

    if (typeof p.codeChallenge !== 'string' || p.codeChallenge.length === 0) return null;
    if (p.codeChallengeMethod !== 'S256') return null;
    if (p.state !== undefined && typeof p.state !== 'string') return null;
    if (p.resource !== undefined && typeof p.resource !== 'string') return null;
    if (typeof p.exp !== 'number' || !Number.isFinite(p.exp) || p.exp <= now) return null;
    if (typeof p.nonce !== 'string' || p.nonce.length === 0) return null;

    return {
      purpose: OAUTH_AUTH_REQ_PURPOSE,
      clientId: p.clientId,
      redirectUri: p.redirectUri,
      scopes,
      codeChallenge: p.codeChallenge,
      codeChallengeMethod: 'S256',
      ...(p.state !== undefined ? { state: p.state } : {}),
      ...(p.resource !== undefined ? { resource: p.resource } : {}),
      exp: p.exp,
      nonce: p.nonce,
    };
  } catch {
    return null;
  }
}

export function resolveApiPublicUrl(env: Env, requestUrl: string): string {
  return (env.API_PUBLIC_URL || new URL(requestUrl).origin).replace(/\/+$/, '');
}

export { AGENT_TOKEN_SCOPES };
