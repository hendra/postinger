import { Hono } from 'hono';
import { createSupabaseAdmin } from '@postinger/db';
import type { AppEnv } from '../types';

export const metaWebhookRoutes = new Hono<AppEnv>();

type SignedRequestPayload = {
  algorithm?: string;
  issued_at?: number;
  user_id?: string;
  profile_id?: string;
};

function base64UrlDecode(input: string): Uint8Array {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  const bin = atob(normalized + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function hmacSha256(secret: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return new Uint8Array(sig);
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function verifySignedRequest(
  signedRequest: string,
  secrets: string[]
): Promise<SignedRequestPayload | null> {
  const [encodedSig, encodedPayload] = signedRequest.split('.', 2);
  if (!encodedSig || !encodedPayload) return null;
  let payload: SignedRequestPayload;
  try {
    payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(encodedPayload))) as SignedRequestPayload;
  } catch {
    return null;
  }
  if (payload.algorithm?.toUpperCase() !== 'HMAC-SHA256') return null;
  const providedSig = base64UrlDecode(encodedSig);
  for (const secret of secrets) {
    if (!secret) continue;
    const expected = await hmacSha256(secret, encodedPayload);
    if (timingSafeEqual(providedSig, expected)) return payload;
  }
  return null;
}

async function readSignedRequest(c: any): Promise<string | null> {
  const contentType = c.req.header('content-type') ?? '';
  if (contentType.includes('application/json')) {
    const body = await c.req.json().catch(() => null) as any;
    const v = body?.signed_request;
    return typeof v === 'string' ? v : null;
  }
  const body = await c.req.parseBody().catch(() => null) as any;
  const v = body?.signed_request;
  return typeof v === 'string' ? v : null;
}

async function revokeMetaAccountsByPlatformUserId(env: AppEnv['Bindings'], platformUserId: string): Promise<number> {
  const supabaseAdmin = createSupabaseAdmin(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
  const now = new Date().toISOString();
  const { data, error } = await supabaseAdmin
    .from('social_accounts')
    .update({
      status: 'revoked',
      encrypted_access_token: null,
      encrypted_refresh_token: null,
      token_expires_at: null,
      updated_at: now,
    })
    .in('platform', ['facebook', 'instagram', 'threads'])
    .eq('platform_account_id', platformUserId)
    .neq('status', 'revoked')
    .select('id');
  if (error) {
    console.error('Meta webhook revoke failed:', error.message);
    return 0;
  }
  return data?.length ?? 0;
}

async function makeConfirmationCode(secret: string, platformUserId: string): Promise<string> {
  const sig = await hmacSha256(secret || 'postinger', `meta-data-deletion:${platformUserId}`);
  return base64UrlEncode(sig.slice(0, 16));
}

function getMetaSecrets(env: AppEnv['Bindings']): string[] {
  return [env.META_APP_SECRET, env.THREADS_APP_SECRET].filter((v): v is string => typeof v === 'string' && v.length > 0);
}

metaWebhookRoutes.post('/meta/deauthorization', async (c) => {
  const signedRequest = await readSignedRequest(c);
  if (!signedRequest) return c.json({ error: 'Invalid request' }, 400);
  const payload = await verifySignedRequest(signedRequest, getMetaSecrets(c.env));
  if (!payload?.user_id) return c.json({ error: 'Invalid signed_request' }, 400);

  await revokeMetaAccountsByPlatformUserId(c.env, payload.user_id);

  // Meta deauthorization callback expects a 200 response.
  return c.json({ ok: true });
});

metaWebhookRoutes.post('/meta/data-deletion', async (c) => {
  const signedRequest = await readSignedRequest(c);
  if (!signedRequest) return c.json({ error: 'Invalid request' }, 400);
  const payload = await verifySignedRequest(signedRequest, getMetaSecrets(c.env));
  if (!payload?.user_id) return c.json({ error: 'Invalid signed_request' }, 400);

  await revokeMetaAccountsByPlatformUserId(c.env, payload.user_id);

  const confirmationCode = await makeConfirmationCode(c.env.META_APP_SECRET || c.env.THREADS_APP_SECRET || 'postinger', payload.user_id);
  const base = (c.env.API_PUBLIC_URL || new URL(c.req.url).origin).replace(/\/$/, '');
  const url = `${base}/v1/webhooks/meta/data-deletion-status?id=${encodeURIComponent(confirmationCode)}`;
  return c.json({ url, confirmation_code: confirmationCode });
});

metaWebhookRoutes.get('/meta/data-deletion-status', async (c) => {
  const id = c.req.query('id') || '';
  if (!id || id.length > 128) return c.json({ error: 'Invalid id' }, 400);
  // Deletion is processed synchronously (tokens/connection revoked). Return completed status.
  return c.json({
    id,
    status: 'completed',
    message: 'Permintaan penghapusan data yang terkait dengan akun Meta telah diproses. Token koneksi dihapus dan koneksi dicabut.',
  });
});

export default metaWebhookRoutes;
