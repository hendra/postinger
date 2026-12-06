import { describe, expect, it } from 'bun:test';
import { decryptToken, encryptToken } from './crypto';

const TEST_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const OTHER_KEY = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';

describe('crypto token encryption', () => {
  it('round-trips OAuth tokens through encryptToken and decryptToken', async () => {
    const plain = 'ya29.a0AfH6SMBx_sample_oauth_token_12345+/=';
    const cipher = await encryptToken(plain, TEST_KEY);

    expect(cipher).not.toBe(plain);
    expect(cipher.startsWith('v1:')).toBe(true);

    const decrypted = await decryptToken(cipher, TEST_KEY);
    expect(decrypted).toBe(plain);
  });

  it('produces different ciphertexts for the same plaintext due to random IV', async () => {
    const plain = 'ig_access_token_same_value';
    const cipher1 = await encryptToken(plain, TEST_KEY);
    const cipher2 = await encryptToken(plain, TEST_KEY);

    expect(cipher1).not.toBe(cipher2);
    expect(await decryptToken(cipher1, TEST_KEY)).toBe(plain);
    expect(await decryptToken(cipher2, TEST_KEY)).toBe(plain);
  });

  it('rejects decryption with a wrong key or malformed ciphertext', async () => {
    const cipher = await encryptToken('secret-token', TEST_KEY);
    await expect(decryptToken(cipher, OTHER_KEY)).rejects.toThrow();
    await expect(decryptToken('invalid-format', TEST_KEY)).rejects.toThrow();
  });
});
