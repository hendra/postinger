import type { AgentTokenScope } from '../types';

export const AGENT_TOKEN_SCOPES = ['read', 'draft', 'schedule', 'publish'] as const;

export function isValidScope(value: string): value is AgentTokenScope {
  return (AGENT_TOKEN_SCOPES as readonly string[]).includes(value);
}

export function normalizeScopes(scopes: unknown): AgentTokenScope[] | null {
  if (!Array.isArray(scopes) || scopes.length === 0) return null;
  const out: AgentTokenScope[] = [];
  for (const s of scopes) {
    if (typeof s !== 'string' || !isValidScope(s)) return null;
    if (!out.includes(s)) out.push(s);
  }
  return out;
}

export function hasScope(scopes: AgentTokenScope[], required: AgentTokenScope): boolean {
  return scopes.includes(required);
}

function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function generateAgentToken(): { raw: string; prefix: string } {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const raw = `pst_${bytesToBase64Url(bytes)}`;
  return { raw, prefix: raw.slice(0, 12) };
}

export async function hashAgentToken(raw: string): Promise<string> {
  const data = new TextEncoder().encode(raw);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

export function isAgentTokenFormat(raw: string): boolean {
  return /^pst_[A-Za-z0-9_-]{32,}$/.test(raw);
}
