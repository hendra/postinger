import { describe, expect, it } from 'bun:test';
import {
  buildExtensionAuthPayload,
  parseExtensionAuthState,
} from './extension-auth';

describe('extension-auth helpers', () => {
  it('validates non-empty alphanumeric/hyphen state parameter', () => {
    expect(parseExtensionAuthState('?ext_state=abc-123_XYZ')).toBe('abc-123_XYZ');
    expect(parseExtensionAuthState('?ext_state=')).toBeNull();
    expect(parseExtensionAuthState('')).toBeNull();
    expect(parseExtensionAuthState('?ext_state=<script>')).toBeNull();
  });

  it('builds typed handoff payload', () => {
    expect(
      buildExtensionAuthPayload({
        state: 'state-1',
        accessToken: 'at-1',
        refreshToken: 'rt-1',
      })
    ).toEqual({
      type: 'POSTINGER_EXTENSION_AUTH',
      state: 'state-1',
      accessToken: 'at-1',
      refreshToken: 'rt-1',
    });
  });
});
