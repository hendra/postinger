import { createSupabaseAdmin } from '@jadwaloka/db';
import { decryptToken, encryptToken } from '../lib/crypto';
import { refreshOAuthToken, type OAuthProviderError } from '../lib/oauth';
import type { Env } from '../types';

type Db = ReturnType<typeof createSupabaseAdmin>;

const DAY_MS = 24 * 60 * 60 * 1000;
const VERIFY_INTERVAL_MS = 24 * 60 * 60 * 1000; // daily
const TRANSIENT_RETRY_MS = 30 * 60 * 1000; // 30 min
const MAX_BATCH = 25;

function nowIso() { return new Date().toISOString(); }
function plusDaysIso(days: number, from = Date.now()) { return new Date(from + days * DAY_MS).toISOString(); }

function isInvalidGrantError(e: unknown): boolean {
  return !!e && typeof e === 'object' && (e as any).code === 'oauth_invalid_grant';
}
function isAppConfigError(e: unknown): boolean {
  return !!e && typeof e === 'object' && (e as any).code === 'oauth_invalid_client';
}
function isTransientError(e: unknown): boolean {
  if (!e || typeof e !== 'object') return true;
  const code = String((e as any).code ?? '');
  const status = Number((e as any).status ?? 0);
  if (isInvalidGrantError(e) || isAppConfigError(e)) return false;
  if (code === 'no_refresh_token') return false;
  if (status === 429 || status >= 500 || status === 0) return true;
  // network/unknown
  return code === 'oauth_refresh_failed' || code === 'oauth_exchange_failed';
}

export async function revokeGoogleTokenBestEffort(token: string | null): Promise<void> {
  if (!token) return;
  try {
    await fetch('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }),
    });
  } catch {
    // best effort; caller handles retry/deadline.
  }
}

async function cancelPendingTargetsForAccount(db: Db, accountId: string) {
  const now = nowIso();
  await (db as any)
    .from('post_targets')
    .update({ status: 'cancelled', next_retry_at: null, locked_at: null, last_error: 'Koneksi YouTube dicabut/kedaluwarsa.', updated_at: now })
    .eq('social_account_id', accountId)
    .in('status', ['pending', 'processing']);
}

async function anonymizeYouTubeDerivedData(db: Db, accountId: string) {
  const now = nowIso();
  const { data: targets, error: targetsErr } = await (db as any)
    .from('post_targets')
    .select('id')
    .eq('social_account_id', accountId);
  if (targetsErr) throw targetsErr;
  const targetIds = (targets ?? []).map((t: any) => t.id).filter(Boolean);
  if (targetIds.length > 0) {
    const { error: logsErr } = await (db as any).from('publish_logs').delete().in('post_target_id', targetIds);
    if (logsErr) throw logsErr;
  }
  const { error: histErr } = await (db as any)
    .from('post_targets')
    .update({ external_post_id: null, published_url: null, last_error: null, updated_at: now })
    .eq('social_account_id', accountId);
  if (histErr) throw histErr;

  for (const table of ['post_target_analytics', 'account_daily_publish_usage']) {
    const { error } = await (db as any).from(table).delete().eq('social_account_id', accountId);
    if (error && !String(error.message || '').toLowerCase().includes('does not exist')) throw error;
  }

  // Remove provider-derived profile/credential fields. Keep row for FK/history integrity.
  const { error: acctErr } = await (db as any)
    .from('social_accounts')
    .update({
      status: 'revoked',
      encrypted_access_token: null,
      encrypted_refresh_token: null,
      token_expires_at: null,
      account_name: 'Deleted account',
      avatar_url: null,
      platform_account_id: `deleted:${accountId}`,
      auth_verification_next_at: null,
      deletion_completed_at: now,
      updated_at: now,
    })
    .eq('id', accountId);
  if (acctErr) throw acctErr;
}

async function upsertYouTubeDeletionRequest(db: Db, params: {
  accountId: string;
  providerUserId: string;
  source: 'user_initiated' | 'google_detected';
  deadlineAt: string;
  lastVerifiedAt: string | null;
}) {
  const requestHash = `youtube:${params.source}:${params.accountId}:${params.deadlineAt.slice(0, 10)}`;
  const { data: existing } = await (db as any)
    .from('platform_data_deletion_requests')
    .select('id, confirmation_code, status')
    .eq('request_hash', requestHash)
    .maybeSingle();
  if (existing?.id) return existing;

  const confirmationCode = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '').slice(0, 8);
  const row = {
    provider: 'youtube',
    provider_user_id: params.providerUserId,
    request_type: 'data_deletion',
    confirmation_code: confirmationCode,
    status: 'pending',
    request_hash: requestHash,
    social_account_id: params.accountId,
    revocation_source: params.source,
    deadline_at: params.deadlineAt,
    last_verified_at: params.lastVerifiedAt,
    retry_count: 0,
    next_retry_at: nowIso(),
    requested_at: nowIso(),
    updated_at: nowIso(),
  };
  const { data, error } = await (db as any)
    .from('platform_data_deletion_requests')
    .insert(row)
    .select('id, confirmation_code, status')
    .single();
  if (error) {
    const { data: raced } = await (db as any)
      .from('platform_data_deletion_requests')
      .select('id, confirmation_code, status')
      .eq('request_hash', requestHash)
      .maybeSingle();
    if (raced?.id) return raced;
    throw error;
  }
  return data;
}

export async function createYouTubeUserInitiatedDeletion(db: Db, env: Env, account: {
  id: string;
  platform_account_id: string;
  encrypted_access_token: string | null;
  encrypted_refresh_token: string | null;
  token_expires_at?: string | null;
}) {
  const now = nowIso();
  const deadlineAt = plusDaysIso(7);
  await cancelPendingTargetsForAccount(db, account.id);

  // Prevent further publishing immediately. Keep encrypted creds temporarily only for revocation retry.
  await (db as any).from('social_accounts').update({
    status: 'revoked',
    revoked_at: now,
    revocation_source: 'user_initiated',
    deletion_deadline_at: deadlineAt,
    auth_verification_next_at: null,
    updated_at: now,
  }).eq('id', account.id);

  let accessToken: string | null = null;
  let refreshToken: string | null = null;
  try { accessToken = account.encrypted_access_token ? await decryptToken(account.encrypted_access_token, env.TOKEN_ENCRYPTION_KEY) : null; } catch {}
  try { refreshToken = account.encrypted_refresh_token ? await decryptToken(account.encrypted_refresh_token, env.TOKEN_ENCRYPTION_KEY) : null; } catch {}

  let revocationOk = false;
  try {
    const token = refreshToken || accessToken;
    if (!token) {
      revocationOk = true;
    } else {
      const res = await fetch('https://oauth2.googleapis.com/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token }),
      });
      // 200 OK or 400 invalid_token (already invalid) are both acceptable end states.
      revocationOk = res.ok || res.status === 400;
    }
  } catch {
    revocationOk = false;
  }

  const req = await upsertYouTubeDeletionRequest(db, {
    accountId: account.id,
    providerUserId: account.platform_account_id,
    source: 'user_initiated',
    deadlineAt,
    lastVerifiedAt: null,
  });

  if (!revocationOk) {
    // Keep encrypted creds only for revocation retry; account is already revoked (no publishing).
    await (db as any).from('platform_data_deletion_requests').update({
      status: 'failed',
      failed_at: nowIso(),
      retry_count: 1,
      next_retry_at: new Date(Date.now() + 15 * 60_000).toISOString(),
      error_message: 'google_revocation_retry_pending',
      updated_at: nowIso(),
    }).eq('id', req.id);
    return req;
  }

  try {
    await anonymizeYouTubeDerivedData(db, account.id);
    await (db as any).from('platform_data_deletion_requests').update({
      status: 'completed', completed_at: nowIso(), failed_at: null, error_message: null, updated_at: nowIso(),
    }).eq('id', req.id);
  } catch (e) {
    await (db as any).from('platform_data_deletion_requests').update({
      status: 'failed', failed_at: nowIso(), retry_count: 1,
      next_retry_at: new Date(Date.now() + 15 * 60_000).toISOString(),
      error_message: (e instanceof Error ? e.message : 'deletion_failed').slice(0, 500), updated_at: nowIso(),
    }).eq('id', req.id);
  }
  return req;
}

export async function processPendingYouTubeDeletions(env: Env, limit = MAX_BATCH) {
  const db = createSupabaseAdmin(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY) as any;
  const now = nowIso();
  const { data: rows } = await db
    .from('platform_data_deletion_requests')
    .select('id, social_account_id, provider_user_id, status, retry_count, deadline_at, revocation_source, error_message')
    .eq('provider', 'youtube')
    .in('status', ['pending', 'failed'])
    .or(`next_retry_at.is.null,next_retry_at.lte.${now}`)
    .order('deadline_at', { ascending: true, nullsFirst: false })
    .limit(limit);
  let completed = 0;
  for (const row of rows ?? []) {
    if (!row.social_account_id) continue;
    try {
      // If revocation is still pending for a user-initiated request, retry revocation first (creds kept only for this).
      if (row.error_message === 'google_revocation_retry_pending') {
        const { data: acc } = await db.from('social_accounts').select('id, encrypted_access_token, encrypted_refresh_token').eq('id', row.social_account_id).maybeSingle();
        const token = acc?.encrypted_refresh_token ? await decryptToken(acc.encrypted_refresh_token, env.TOKEN_ENCRYPTION_KEY).catch(() => null)
          : acc?.encrypted_access_token ? await decryptToken(acc.encrypted_access_token, env.TOKEN_ENCRYPTION_KEY).catch(() => null)
          : null;
        if (token) {
          const res = await fetch('https://oauth2.googleapis.com/revoke', {
            method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }),
          }).catch(() => null);
          const ok = !!res && (res.ok || res.status === 400);
          if (!ok) {
            // If deadline passed, proceed to data deletion anyway.
            const pastDeadline = row.deadline_at ? new Date(row.deadline_at).getTime() <= Date.now() : false;
            if (!pastDeadline) {
              await db.from('platform_data_deletion_requests').update({ status: 'failed', retry_count: (row.retry_count ?? 0) + 1, next_retry_at: new Date(Date.now() + 30 * 60_000).toISOString(), error_message: 'google_revocation_retry_pending', updated_at: nowIso() }).eq('id', row.id);
              continue;
            }
          }
        }
      }

      await anonymizeYouTubeDerivedData(db as Db, row.social_account_id);
      await db.from('platform_data_deletion_requests').update({ status: 'completed', completed_at: nowIso(), failed_at: null, error_message: null, updated_at: nowIso() }).eq('id', row.id);
      completed++;
    } catch (e) {
      await db.from('platform_data_deletion_requests').update({
        status: 'failed', failed_at: nowIso(), retry_count: (row.retry_count ?? 0) + 1,
        next_retry_at: new Date(Date.now() + 30 * 60_000).toISOString(),
        error_message: (e instanceof Error ? e.message : 'deletion_failed').slice(0, 500), updated_at: nowIso(),
      }).eq('id', row.id);
    }
  }
  return { processed: (rows ?? []).length, completed };
}

export async function verifyYouTubeAuthorizations(env: Env, limit = MAX_BATCH) {
  const db = createSupabaseAdmin(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY) as any;
  const now = nowIso();
  const { data: accounts } = await db
    .from('social_accounts')
    .select('id, workspace_id, platform, platform_account_id, status, encrypted_access_token, encrypted_refresh_token, token_expires_at, last_auth_verified_at, auth_verification_next_at, auth_verification_fail_count')
    .eq('platform', 'youtube')
    .eq('status', 'connected')
    .or(`auth_verification_next_at.is.null,auth_verification_next_at.lte.${now}`)
    .order('auth_verification_next_at', { ascending: true, nullsFirst: true })
    .limit(limit);

  let verified = 0;
  let revoked = 0;
  let transient = 0;

  for (const acc of accounts ?? []) {
    // Skip accounts that were already revoked/deleted in race.
    if (acc.status !== 'connected') continue;
    const refreshToken = acc.encrypted_refresh_token ? await decryptToken(acc.encrypted_refresh_token, env.TOKEN_ENCRYPTION_KEY).catch(() => null) : null;
    if (!refreshToken) {
      // Cannot verify without refresh token; schedule retry but don't treat as confirmed revocation.
      await db.from('social_accounts').update({ auth_verification_next_at: new Date(Date.now() + TRANSIENT_RETRY_MS).toISOString(), auth_verification_fail_count: (acc.auth_verification_fail_count ?? 0) + 1, updated_at: nowIso() }).eq('id', acc.id).eq('status', 'connected');
      transient++;
      continue;
    }

    try {
      const refreshed = await refreshOAuthToken('youtube', refreshToken, {
        GOOGLE_CLIENT_ID: env.GOOGLE_CLIENT_ID,
        GOOGLE_CLIENT_SECRET: env.GOOGLE_CLIENT_SECRET,
      });
      // Conditional update: only if still connected and refresh token unchanged.
      await db.from('social_accounts').update({
        encrypted_access_token: await encryptToken(refreshed.accessToken, env.TOKEN_ENCRYPTION_KEY),
        encrypted_refresh_token: refreshed.refreshToken ? await encryptToken(refreshed.refreshToken, env.TOKEN_ENCRYPTION_KEY) : acc.encrypted_refresh_token,
        token_expires_at: refreshed.expiresAt,
        last_auth_verified_at: nowIso(),
        auth_verification_next_at: new Date(Date.now() + VERIFY_INTERVAL_MS).toISOString(),
        auth_verification_fail_count: 0,
        updated_at: nowIso(),
      }).eq('id', acc.id).eq('status', 'connected').eq('encrypted_refresh_token', acc.encrypted_refresh_token);
      verified++;
    } catch (e) {
      if (isInvalidGrantError(e)) {
        const detectedAt = Date.now();
        const lastVerified = acc.last_auth_verified_at ? new Date(acc.last_auth_verified_at).getTime() : null;
        // Conservative: if we don't know exact external revocation time, use last verified + 30 days; else now + 30 days.
        const deadlineAt = plusDaysIso(30, Math.min(detectedAt, lastVerified ?? detectedAt));
        await cancelPendingTargetsForAccount(db as Db, acc.id);
        await db.from('social_accounts').update({
          status: 'revoked',
          encrypted_access_token: null,
          encrypted_refresh_token: null,
          token_expires_at: null,
          revoked_at: nowIso(),
          revocation_source: 'google_detected',
          deletion_deadline_at: deadlineAt,
          auth_verification_next_at: null,
          updated_at: nowIso(),
        }).eq('id', acc.id).eq('status', 'connected');
        await upsertYouTubeDeletionRequest(db as Db, {
          accountId: acc.id,
          providerUserId: acc.platform_account_id,
          source: 'google_detected',
          deadlineAt,
          lastVerifiedAt: acc.last_auth_verified_at ?? null,
        });
        // attempt immediate deletion too
        try {
          await anonymizeYouTubeDerivedData(db as Db, acc.id);
          const { data: req } = await db.from('platform_data_deletion_requests').select('id').eq('social_account_id', acc.id).eq('provider', 'youtube').eq('revocation_source', 'google_detected').order('created_at', { ascending: false }).limit(1).maybeSingle();
          if (req?.id) await db.from('platform_data_deletion_requests').update({ status: 'completed', completed_at: nowIso(), updated_at: nowIso() }).eq('id', req.id);
        } catch {}
        revoked++;
      } else if (isAppConfigError(e)) {
        // Preserve credentials, surface operational issue, retry later.
        await db.from('social_accounts').update({ auth_verification_next_at: new Date(Date.now() + TRANSIENT_RETRY_MS).toISOString(), auth_verification_fail_count: (acc.auth_verification_fail_count ?? 0) + 1, updated_at: nowIso() }).eq('id', acc.id).eq('status', 'connected').eq('encrypted_refresh_token', acc.encrypted_refresh_token);
        transient++;
      } else {
        // Transient (429/5xx/network/unknown)
        await db.from('social_accounts').update({ auth_verification_next_at: new Date(Date.now() + TRANSIENT_RETRY_MS).toISOString(), auth_verification_fail_count: (acc.auth_verification_fail_count ?? 0) + 1, updated_at: nowIso() }).eq('id', acc.id).eq('status', 'connected').eq('encrypted_refresh_token', acc.encrypted_refresh_token);
        transient++;
      }
    }
  }

  return { checked: (accounts ?? []).length, verified, revoked, transient };
}
