import { describe, expect, it } from 'bun:test';
import { generateAgentToken, hashAgentToken, isAgentTokenFormat, normalizeScopes, hasScope } from './agent-tokens';

describe('agent tokens', () => {
  it('generates a prefixed random token and hashes it', async () => {
    const { raw, prefix } = generateAgentToken();
    expect(raw.startsWith('pst_')).toBe(true);
    expect(prefix).toBe(raw.slice(0, 12));
    expect(isAgentTokenFormat(raw)).toBe(true);
    const hash = await hashAgentToken(raw);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hash).toBe(await hashAgentToken(raw));
    expect(hash).not.toBe(raw);
  });

  it('rejects malformed tokens and invalid scopes', () => {
    expect(isAgentTokenFormat('bad')).toBe(false);
    expect(isAgentTokenFormat('pst_short')).toBe(false);
    expect(normalizeScopes(['read', 'draft'])).toEqual(['read', 'draft']);
    expect(normalizeScopes(['read', 'read'])).toEqual(['read']);
    expect(normalizeScopes([])).toBeNull();
    expect(normalizeScopes(['admin'])).toBeNull();
    expect(hasScope(['read'], 'read')).toBe(true);
    expect(hasScope(['read'], 'draft')).toBe(false);
  });
});
