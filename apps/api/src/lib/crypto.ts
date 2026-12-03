const VERSION_PREFIX = 'v1';
const IV_LENGTH = 12;

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

async function importAesKey(secret: string): Promise<CryptoKey> {
  let rawKey: Uint8Array;

  if (/^[0-9a-fA-F]{64}$/.test(secret)) {
    rawKey = hexToBytes(secret);
  } else {
    const encoded = new TextEncoder().encode(secret);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    rawKey = new Uint8Array(digest);
  }

  return crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

/**
 * Encrypts an OAuth token using AES-256-GCM with a random 96-bit IV.
 */
export async function encryptToken(plain: string, key: string): Promise<string> {
  if (!key) {
    throw new Error('TOKEN_ENCRYPTION_KEY is required');
  }
  const cryptoKey = await importAesKey(key);
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
  const plaintextBytes = new TextEncoder().encode(plain);
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    cryptoKey,
    plaintextBytes
  );

  return `${VERSION_PREFIX}:${toBase64(iv)}:${toBase64(new Uint8Array(cipherBuffer))}`;
}

/**
 * Decrypts a versioned AES-256-GCM ciphertext produced by encryptToken.
 */
export async function decryptToken(cipher: string, key: string): Promise<string> {
  if (!key) {
    throw new Error('TOKEN_ENCRYPTION_KEY is required');
  }
  const parts = cipher.split(':');
  if (parts.length !== 3 || parts[0] !== VERSION_PREFIX) {
    throw new Error('Invalid encrypted token format');
  }

  const iv = fromBase64(parts[1]);
  const cipherBytes = fromBase64(parts[2]);
  if (iv.length !== IV_LENGTH) {
    throw new Error('Invalid IV length');
  }

  const cryptoKey = await importAesKey(key);
  const plainBuffer = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    cryptoKey,
    cipherBytes
  );

  return new TextDecoder().decode(plainBuffer);
}
