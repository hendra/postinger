// OAuth state handling for jadwaloka.id social publishing.
//
// Payload shape (encrypted at rest):
//
//   { purpose: 'oauth_state', userId, platform, exp, nonce, codeVerifier? }
//
// Encryption: AES-256-GCM via `apps/api/src/lib/crypto.encryptToken`, then base64url.
// TTL: 10 minutes — exp is epoch milliseconds.
import type { Platform } from '@jadwaloka/db';
import { PHASE1_PLATFORMS } from '@jadwaloka/shared';
import { decryptToken, encryptToken } from './crypto';

export const OAUTH_STATE_PURPOSE = 'oauth_state';
export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000; // 10-minute TTL

export type OAuthStatePayload = {
  purpose: 'oauth_state';
  userId: string;
  workspaceId?: string;
  platform: Platform;
  exp: number;
  nonce: string;
  codeVerifier?: string;
};

function base64UrlEncodeString(value: string): string {
  return btoa(value).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecodeString(value: string): string {
  let b64 = value.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4 !== 0) b64 += '=';
  return atob(b64);
}

function isPlatform(value: unknown): value is Platform {
  return typeof value === 'string' && (PHASE1_PLATFORMS as readonly string[]).includes(value);
}

export async function encodeOAuthState(payload: OAuthStatePayload, key: string): Promise<string> {
  if (!key) {
    throw new Error('TOKEN_ENCRYPTION_KEY is required');
  }
  const cipher = await encryptToken(JSON.stringify(payload), key);
  return base64UrlEncodeString(cipher);
}

export async function decodeOAuthState(
  state: string,
  key: string,
  now = Date.now()
): Promise<OAuthStatePayload | null> {
  // Untrusted input: any malformed, tampered, expired, or wrong-purpose state -> null. Never throws.
  try {
    if (typeof state !== 'string' || state.length === 0) return null;
    if (typeof key !== 'string' || key.length === 0) return null;
    if (typeof now !== 'number' || !Number.isFinite(now)) return null;

    const cipher = base64UrlDecodeString(state);
    const plain = await decryptToken(cipher, key);

    let payload: unknown;
    try {
      payload = JSON.parse(plain);
    } catch {
      return null;
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
    const p = payload as Record<string, unknown>;

    if (p.purpose !== OAUTH_STATE_PURPOSE) return null;
    if (!isPlatform(p.platform)) return null;
    if (typeof p.userId !== 'string' || p.userId.length === 0) return null;
    if (typeof p.exp !== 'number' || !Number.isFinite(p.exp) || p.exp <= now) return null;
    if (typeof p.nonce !== 'string' || p.nonce.length === 0) return null;
    if (p.codeVerifier !== undefined && typeof p.codeVerifier !== 'string') return null;
    if (p.workspaceId !== undefined && typeof p.workspaceId !== 'string') return null;

    return payload as OAuthStatePayload;
  } catch {
    return null;
  }
}
