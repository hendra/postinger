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

type DeletionStatus = 'pending' | 'processing' | 'completed' | 'failed';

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
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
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
  secrets: Array<{ name: string; value: string }>
): Promise<{ payload: SignedRequestPayload; secretName: string; secretValue: string } | null> {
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
    if (!secret.value) continue;
    const expected = await hmacSha256(secret.value, encodedPayload);
    if (timingSafeEqual(providedSig, expected)) return { payload, secretName: secret.name, secretValue: secret.value };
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

function getMetaSecrets(env: AppEnv['Bindings']): Array<{ name: string; value: string }> {
  return [
    { name: 'meta', value: env.META_APP_SECRET || '' },
    { name: 'threads', value: env.THREADS_APP_SECRET || '' },
  ].filter((s) => s.value.length > 0);
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function randomCode(): string {
  return base64UrlEncode(crypto.getRandomValues(new Uint8Array(24)));
}

type ProviderApp = 'meta' | 'threads';

function platformsForProviderApp(providerApp: ProviderApp): Array<'facebook' | 'instagram' | 'threads'> {
  return providerApp === 'threads' ? ['threads'] : ['facebook', 'instagram'];
}

async function findAffectedAccounts(env: AppEnv['Bindings'], providerUserId: string, providerApp: ProviderApp) {
  const db = createSupabaseAdmin(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY) as any;
  const platforms = platformsForProviderApp(providerApp);

  // Primary mapping: explicit provider-authorizing-user-id (correct for FB pages / IG assets / Threads).
  const { data: mapped, error: mappedErr } = await db
    .from('social_accounts')
    .select('id, workspace_id, platform, status, provider_authorizing_user_id')
    .in('platform', platforms)
    .eq('provider_authorizing_user_id', providerUserId);
  if (mappedErr) throw mappedErr;

  // Legacy compatibility: only rows with no mapping yet, matched by platform_account_id.
  const { data: legacy, error: legacyErr } = await db
    .from('social_accounts')
    .select('id, workspace_id, platform, status, provider_authorizing_user_id')
    .in('platform', platforms)
    .is('provider_authorizing_user_id', null)
    .eq('platform_account_id', providerUserId);
  if (legacyErr) throw legacyErr;

  const byId = new Map<string, any>();
  for (const row of [...(mapped ?? []), ...(legacy ?? [])]) byId.set(row.id, row);
  return Array.from(byId.values()) as Array<{ id: string; workspace_id: string; platform: string; status: string }>;
}

async function applyDeletionForAccounts(env: AppEnv['Bindings'], accountIds: string[], requestType: 'deauthorization' | 'data_deletion') {
  if (accountIds.length === 0) return { cancelledTargets: 0 };
  const db = createSupabaseAdmin(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY) as any;
  const now = new Date().toISOString();

  // Find targets for these accounts so we can remove provider-derived logs/metadata.
  const { data: targets, error: targetsErr } = await db
    .from('post_targets')
    .select('id')
    .in('social_account_id', accountIds);
  if (targetsErr) throw targetsErr;
  const targetIds = (targets ?? []).map((t: any) => t.id).filter(Boolean);

  if (targetIds.length > 0) {
    // Provider response metadata.
    const { error: logsErr } = await db.from('publish_logs').delete().in('post_target_id', targetIds);
    if (logsErr) throw logsErr;
  }

  // Prevent further publishing and remove provider-derived target metadata.
  const { error: targetErr } = await db
    .from('post_targets')
    .update({
      status: 'cancelled',
      next_retry_at: null,
      locked_at: null,
      last_error: null,
      external_post_id: null,
      published_url: null,
      updated_at: now,
    })
    .in('social_account_id', accountIds)
    .in('status', ['pending', 'processing']);
  if (targetErr) throw targetErr;

  // For completed/failed/cancelled historical targets, also anonymize provider-derived identifiers.
  const { error: histErr } = await db
    .from('post_targets')
    .update({ external_post_id: null, published_url: null, last_error: null, updated_at: now })
    .in('social_account_id', accountIds);
  if (histErr) throw histErr;

  // Remove provider-derived analytics/cache/usage tied to the account.
  for (const table of ['post_target_analytics', 'account_daily_publish_usage']) {
    const { error } = await db.from(table).delete().in('social_account_id', accountIds);
    // Ignore missing optional tables in older environments; fail on real errors.
    if (error && !String(error.message || '').toLowerCase().includes('does not exist')) throw error;
  }

  // Remove platform-derived credentials/profile data from the connection record.
  const accountUpdate: Record<string, unknown> = {
    status: 'revoked',
    encrypted_access_token: null,
    encrypted_refresh_token: null,
    token_expires_at: null,
    account_name: 'Deleted account',
    avatar_url: null,
    updated_at: now,
  };
  // For explicit data deletion requests, also remove platform account identifier mapping.
  // Keep row to avoid breaking historical FK references; tombstone identifier prevents reuse/matching.
  // (If schema disallows null/format, this is still safe because we only do it for data_deletion.)
  if (requestType === 'data_deletion') {
    // Use per-row tombstone via SQL would be ideal; do per account id.
    for (const id of accountIds) {
      const { error } = await db
        .from('social_accounts')
        .update({ ...accountUpdate, platform_account_id: `deleted:${id}` } as any)
        .eq('id', id);
      if (error) throw error;
    }
  } else {
    const { error } = await db
      .from('social_accounts')
      .update(accountUpdate as any)
      .in('id', accountIds);
    if (error) throw error;
  }

  return { cancelledTargets: 0 };
}

async function upsertDeletionRequest(env: AppEnv['Bindings'], params: {
  provider: string;
  providerUserId: string;
  requestType: 'deauthorization' | 'data_deletion';
  requestHash: string;
}) {
  const db = createSupabaseAdmin(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY) as any;
  const { data: existing } = await db
    .from('platform_data_deletion_requests')
    .select('id, confirmation_code, status')
    .eq('request_hash', params.requestHash)
    .maybeSingle();
  if (existing?.confirmation_code) return existing as { id: string; confirmation_code: string; status: DeletionStatus };

  const row = {
    provider: params.provider,
    provider_user_id: params.providerUserId,
    request_type: params.requestType,
    confirmation_code: randomCode(),
    status: 'pending' as DeletionStatus,
    request_hash: params.requestHash,
    requested_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await db
    .from('platform_data_deletion_requests')
    .insert(row)
    .select('id, confirmation_code, status')
    .single();
  if (error) {
    // Race/idempotency: re-read
    const { data: raced } = await db
      .from('platform_data_deletion_requests')
      .select('id, confirmation_code, status')
      .eq('request_hash', params.requestHash)
      .maybeSingle();
    if (raced?.confirmation_code) return raced as { id: string; confirmation_code: string; status: DeletionStatus };
    throw error;
  }
  return data as { id: string; confirmation_code: string; status: DeletionStatus };
}

async function processDeletionRequest(env: AppEnv['Bindings'], requestId: string, providerUserId: string, providerApp: ProviderApp, requestType: 'deauthorization' | 'data_deletion') {
  const db = createSupabaseAdmin(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY) as any;
  const now = new Date().toISOString();
  const { error: processingError } = await db.from('platform_data_deletion_requests').update({ status: 'processing', processed_at: now, updated_at: now, error_message: null }).eq('id', requestId);
  if (processingError) throw processingError;
  try {
    const accounts = await findAffectedAccounts(env, providerUserId, providerApp);
    const accountIds = accounts.map((a) => a.id);

    // Safety: do not claim deletion completed when unresolved legacy mappings exist for this provider app.
    if (accountIds.length === 0) {
      const platforms = platformsForProviderApp(providerApp);
      const { data: unresolvedLegacy, error: unresolvedErr } = await db
        .from('social_accounts')
        .select('id')
        .in('platform', platforms)
        .is('provider_authorizing_user_id', null)
        .neq('status', 'revoked')
        .limit(1);
      if (unresolvedErr) throw unresolvedErr;
      if ((unresolvedLegacy ?? []).length > 0) {
        const { error: legacyStatusError } = await db.from('platform_data_deletion_requests').update({
          status: 'failed',
          affected_social_account_ids: [],
          failed_at: new Date().toISOString(),
          error_message: 'Unresolved legacy account mapping; manual verification/reconnect required before confirming deletion.',
          updated_at: new Date().toISOString(),
        }).eq('id', requestId);
        if (legacyStatusError) throw legacyStatusError;
        return { ok: false as const, error: 'unresolved_legacy_mapping' };
      }
    }

    await applyDeletionForAccounts(env, accountIds, requestType);
    const { error: completionError } = await db.from('platform_data_deletion_requests').update({
      status: 'completed',
      affected_social_account_ids: accountIds,
      completed_at: new Date().toISOString(),
      failed_at: null,
      error_message: null,
      updated_at: new Date().toISOString(),
    }).eq('id', requestId);
    if (completionError) throw completionError;
    return { ok: true as const, affected: accountIds.length };
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Unknown error';
    await db.from('platform_data_deletion_requests').update({
      status: 'failed',
      failed_at: new Date().toISOString(),
      error_message: message.slice(0, 500),
      updated_at: new Date().toISOString(),
    }).eq('id', requestId);
    return { ok: false as const, error: message };
  }
}

metaWebhookRoutes.post('/meta/deauthorization', async (c) => {
  const signedRequest = await readSignedRequest(c);
  if (!signedRequest) return c.json({ error: 'Invalid request' }, 400);
  const verified = await verifySignedRequest(signedRequest, getMetaSecrets(c.env));
  if (!verified?.payload.user_id) return c.json({ error: 'Invalid signed_request' }, 400);

  const providerUserId = verified.payload.user_id;
  const providerApp = verified.secretName as ProviderApp;
  const requestHash = await sha256Hex(`${providerApp}:deauthorization:${providerUserId}:${signedRequest.split('.')[1] ?? ''}`);
  const req = await upsertDeletionRequest(c.env, { provider: providerApp, providerUserId, requestType: 'deauthorization', requestHash });
  if (req.status !== 'completed') {
    await processDeletionRequest(c.env, req.id, providerUserId, providerApp, 'deauthorization');
  }
  return c.json({ ok: true });
});

metaWebhookRoutes.post('/meta/data-deletion', async (c) => {
  const signedRequest = await readSignedRequest(c);
  if (!signedRequest) return c.json({ error: 'Invalid request' }, 400);
  const verified = await verifySignedRequest(signedRequest, getMetaSecrets(c.env));
  if (!verified?.payload.user_id) return c.json({ error: 'Invalid signed_request' }, 400);

  const providerUserId = verified.payload.user_id;
  const providerApp = verified.secretName as ProviderApp;
  const requestHash = await sha256Hex(`${providerApp}:data_deletion:${providerUserId}:${signedRequest.split('.')[1] ?? ''}`);
  const req = await upsertDeletionRequest(c.env, { provider: providerApp, providerUserId, requestType: 'data_deletion', requestHash });
  if (req.status !== 'completed') {
    const result = await processDeletionRequest(c.env, req.id, providerUserId, providerApp, 'data_deletion');
    if (!result.ok) return c.json({ error: 'Deletion processing failed' }, 500);
  }

  const base = (c.env.API_PUBLIC_URL || new URL(c.req.url).origin).replace(/\/$/, '');
  const url = `${base}/v1/webhooks/meta/data-deletion-status?id=${encodeURIComponent(req.confirmation_code)}`;
  return c.json({ url, confirmation_code: req.confirmation_code });
});

metaWebhookRoutes.get('/meta/data-deletion-status', async (c) => {
  const id = c.req.query('id') || '';
  if (!id || id.length > 256) return c.json({ error: 'Not found' }, 404);
  const db = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY) as any;
  const { data } = await db
    .from('platform_data_deletion_requests')
    .select('confirmation_code, status')
    .eq('confirmation_code', id)
    .maybeSingle();
  if (!data) return c.json({ error: 'Not found' }, 404);
  const status = data.status as DeletionStatus;
  const message = status === 'completed'
    ? 'Permintaan penghapusan data telah diproses.'
    : status === 'failed'
      ? 'Permintaan penghapusan data gagal diproses. Silakan hubungi dukungan.'
      : 'Permintaan penghapusan data sedang diproses.';
  return c.json({ id: data.confirmation_code, status, message });
});

export default metaWebhookRoutes;
