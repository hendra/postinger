import { createSupabaseAdmin } from '@postinger/db';
import { decryptToken, encryptToken } from '../lib/crypto';
import { getPublisher, PublisherError } from '../publishers';
import { createPresignedGetUrl, deleteTigrisObject } from '../lib/tigris';
import { sendBrevoEmail } from '../lib/brevo';
import { MESSAGES_ID, getDailyPublishLimit, isPlatformAvailable, type Phase1Platform } from '@postinger/shared';
import { getBillingPublishableAccountIds } from '../lib/plans';
import { nextPacificMidnight } from './time';
import { isPublishingDisabledInStaging } from '../lib/publishing-environment';
import type { Env } from '../types';
import type { ServerObservability } from '@postinger/observability/server';
import { formatProviderDiagnostic } from '@postinger/observability';

function utcDayStart(d = new Date()): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}
function nextUtcMidnight(d = new Date()): string {
  const next = utcDayStart(d);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString();
}
function utcDayString(d = new Date()): string {
  return utcDayStart(d).toISOString().slice(0, 10);
}

const BACKOFF_MIN = [1, 5, 15];

async function mapWithConcurrency<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const idx = i++; out[idx] = await fn(items[idx]); }
  }));
  return out;
}

export async function runScheduledPublisher(
  env: Env,
  opts?: {
    observability?: ServerObservability;
    waitUntil?: (promise: Promise<unknown>) => void;
    correlationId?: string;
    maintenance?: boolean;
    dispatchPostId?: string;
    dispatchMessageId?: string;
    dispatchReceivedAt?: number;
  }
): Promise<{ claimed: number; published: number; failed: number; deferred: number; cleaned: number; runId: string }> {
  const runId = crypto.randomUUID();
  const stats = { claimed: 0, published: 0, failed: 0, deferred: 0, cleaned: 0, runId };
  if (isPublishingDisabledInStaging(env)) {
    console.log(JSON.stringify({ event: 'publisher.run.disabled', runId, reason: 'staging_publishing_disabled' }));
    return stats;
  }

  const db = createSupabaseAdmin(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
  const startedAt = Date.now();
  const obs = opts?.observability;
  const environment = (env.POSTHOG_ENVIRONMENT?.trim()) || ((env.API_PUBLIC_URL || '').includes('localhost') ? 'development'
    : (env.API_PUBLIC_URL || '').includes('workers.dev') ? 'staging'
      : env.API_PUBLIC_URL ? 'production' : 'unknown');
  const capturePublisherError = (error: unknown, context: {
    operation: string;
    platform?: string;
    postId?: string;
    postTargetId?: string;
    socialAccountId?: string;
    workspaceId?: string;
    attempt?: number;
    httpStatus?: number;
    providerErrorCode?: string;
    providerErrorSubcode?: string;
    providerErrorType?: string;
    providerTraceId?: string;
    errorCategory?: any;
    retryable?: boolean;
  }) => {
    try {
      obs?.captureException(error, {
        service: 'postinger-publisher',
        environment,
        release: env.POSTHOG_RELEASE,
        requestId: runId,
        correlationId: runId,
        ...context,
      });
    } catch (captureError) {
      console.warn(JSON.stringify({
        event: 'publisher.observability.capture_failed',
        operation: context.operation,
        runId,
        postId: context.postId,
        postTargetId: context.postTargetId,
        reason: captureError instanceof Error ? captureError.message : String(captureError),
      }));
    }
  };
  const correlationId = opts?.correlationId ?? runId;
  console.log(JSON.stringify({ event: 'publisher.run.start', runId, correlationId }));

  const { data: claimed, error: claimError } = opts?.dispatchPostId
    ? await db.rpc('claim_due_post_targets', { p_post_id: opts.dispatchPostId, p_claim_token: opts.dispatchMessageId ?? correlationId, p_limit: 20 })
    : await db.rpc('claim_due_targets', { p_limit: 20 });
  if (claimError) {
    capturePublisherError(claimError, { operation: 'publisher.claim_due_targets', errorCategory: 'unknown', retryable: true });
    throw claimError;
  }
  const targets = (claimed ?? []) as any[];
  stats.claimed = targets.length;
  const releaseUnstartedClaims = async () => {
    if (targets.length === 0) return;
    const { error } = await db.from('post_targets').update({
      status: 'pending', locked_at: null, claim_token: null, updated_at: new Date().toISOString(),
    }).in('id', targets.map((target) => target.id))
      .eq('status', 'processing')
      .eq('locked_at', targets[0].locked_at)
      .is('provider_started_at', null);
    if (error) console.error(JSON.stringify({ event: 'publisher.claim.release_failed', runId, error: error.message }));
  };
  if (opts?.dispatchPostId && opts.dispatchReceivedAt !== undefined) {
    const matchedDeliveryIds = targets.filter((target) => target.post_id === opts.dispatchPostId).map((target) => target.id);
    console.log(JSON.stringify({
      event: 'publisher.queue.claimed',
      runId,
      correlationId,
      postId: opts.dispatchPostId,
      deliveryIds: matchedDeliveryIds,
      dispatchToProcessingMs: Date.now() - opts.dispatchReceivedAt,
    }));
  }

  if (targets.length === 0 && !opts?.maintenance) {
    console.log(JSON.stringify({ event: 'publisher.run.empty', runId, correlationId }));
    return stats;
  }

  if (targets.length > 0) {
    // fetch full target rows with relations
    const ids = targets.map((t) => t.id);
    const { data: full, error: fullError } = await db
      .from('post_targets')
      .select('*, posts(*), social_accounts(id, platform, platform_account_id, status, encrypted_access_token, encrypted_refresh_token, token_expires_at)')
      .in('id', ids);
    const rows = (full ?? []) as any[];
    if (fullError || rows.length !== targets.length) {
      await releaseUnstartedClaims();
      throw fullError ?? new Error('Claimed publishing deliveries could not all be loaded');
    }

    // build media map
    const postIds = [...new Set(rows.map(r => r.post_id))];
    const { data: posts, error: postsError } = await db.from('posts').select('id, media_asset_ids').in('id', postIds);
    if (postsError) {
      await releaseUnstartedClaims();
      throw postsError;
    }
    const allAssetIds = [...new Set((posts ?? []).flatMap((p: any) => p.media_asset_ids ?? []))];
    const { data: assets, error: assetsError } = allAssetIds.length ? await db.from('media_assets').select('id, object_key, content_type, size_bytes, status').in('id', allAssetIds) : { data: [] as any[], error: null };
    if (assetsError) {
      await releaseUnstartedClaims();
      throw assetsError;
    }
    const assetMap = new Map((assets ?? []).map((a: any) => [a.id, a]));

    // D13: precompute publishable accounts per workspace for this run.
    const allowedByWorkspace = new Map<string, Set<string> | null>();
    for (const workspaceId of new Set(rows.map((r) => r.workspace_id))) {
      allowedByWorkspace.set(workspaceId, await getBillingPublishableAccountIds(db, workspaceId));
    }

    await mapWithConcurrency(rows, 4, async (row) => {
      const post = row.posts;
      const acc = row.social_accounts;
      if (!post || !acc) {
        await abandonTarget(db, row, 'Akun sosial media atau postingan terkait tidak ditemukan.');
        capturePublisherError(new Error('Publish target missing post or social account relation'), {
          operation: 'publisher.resolve_target',
          platform: String(row.platform),
          postId: row.post_id,
          postTargetId: row.id,
          socialAccountId: row.social_account_id,
          workspaceId: row.workspace_id,
          errorCategory: 'unknown',
          retryable: false,
        });
        stats.failed++;
        return;
      }

      if (!isPlatformAvailable(String(row.platform))) {
        await db.from('post_targets').update({
          status: 'pending',
          next_retry_at: null,
          locked_at: null,
          last_error: MESSAGES_ID.PLATFORM_UNAVAILABLE,
          updated_at: new Date().toISOString(),
        }).eq('id', row.id);
        await db.from('publish_logs').insert({ workspace_id: row.workspace_id, post_id: row.post_id, post_target_id: row.id, platform: row.platform, status: 'deferred', attempt: row.attempts + 1, response_code: null, error_message: MESSAGES_ID.PLATFORM_UNAVAILABLE });
        stats.deferred++;
        return;
      }

      if (acc.status !== 'connected') {
        await abandonTarget(db, row, MESSAGES_ID.OAUTH_FAILED);
        await db.rpc('finalize_post', { p_post_id: row.post_id });
        stats.failed++;
        return;
      }

      const allowedAccounts = allowedByWorkspace.get(row.workspace_id);
      if (allowedAccounts && !allowedAccounts.has(row.social_account_id)) {
        await db.from('post_targets').update({
          status: 'pending',
          next_retry_at: null,
          locked_at: null,
          last_error: MESSAGES_ID.QUOTA_SOCIAL_PLATFORM_EXCEEDED,
          updated_at: new Date().toISOString(),
        }).eq('id', row.id);
        await db.from('publish_logs').insert({ workspace_id: row.workspace_id, post_id: row.post_id, post_target_id: row.id, platform: row.platform, status: 'deferred', attempt: row.attempts + 1, response_code: null, error_message: MESSAGES_ID.QUOTA_SOCIAL_PLATFORM_EXCEEDED });
        stats.deferred++;
        return;
      }

      // Enforce stored publishing consent for platforms that require explicit notice/consent.
      if (['tiktok', 'youtube'].includes(String(row.platform))) {
        const { computePublishingConsentFingerprint, getPublishingConsentFailureReason, readConsentMediaVersions } = await import('../lib/publishing-consent');
        const mediaIds = Array.isArray(post.media_asset_ids) ? post.media_asset_ids : [];
        let mediaVersions: string[] | null = null;
        let mediaIdentityVerified = false;
        try {
          mediaVersions = await readConsentMediaVersions({
            assets: (assets ?? []) as Array<{ id: string; object_key: string }>,
            mediaAssetIds: mediaIds,
            storage: env,
          });
          mediaIdentityVerified = mediaVersions !== null;
        } catch (err) {
          mediaVersions = null;
          mediaIdentityVerified = false;
          console.warn(JSON.stringify({
            event: 'publisher.consent.media_identity_check_failed',
            runId,
            postId: row.post_id,
            postTargetId: row.id,
            platform: row.platform,
            workspaceId: row.workspace_id,
            reason: err instanceof Error ? err.message : String(err),
          }));
        }
        const expected = mediaVersions && await computePublishingConsentFingerprint({
          workspaceId: row.workspace_id,
          platform: row.platform,
          socialAccountId: row.social_account_id,
          caption: post.caption ?? '',
          mediaAssetIds: mediaIds,
          mediaVersions,
          platformOptions: row.platform_options ?? {},
          scheduledAt: post.scheduled_at ?? null,
        });
        const consentFailureReason = getPublishingConsentFailureReason({
          consentUserId: row.consent_user_id,
          consentFingerprint: row.consent_fingerprint,
          consentAcceptedAt: row.consent_accepted_at,
          mediaIdentityVerified,
          expectedFingerprint: expected,
        });
        if (consentFailureReason) {
          const message = 'Persetujuan publikasi diperlukan/ tidak valid. Tinjau kembali konten dan beri persetujuan di dashboard.';
          console.warn(JSON.stringify({
            event: 'publisher.consent.invalid',
            runId,
            correlationId,
            postId: row.post_id,
            postTargetId: row.id,
            platform: row.platform,
            workspaceId: row.workspace_id,
            socialAccountId: row.social_account_id,
            reason: consentFailureReason,
            hasConsentActor: Boolean(row.consent_user_id),
            hasConsentFingerprint: Boolean(row.consent_fingerprint),
            hasConsentAcceptedAt: Boolean(row.consent_accepted_at),
            mediaIdentityVerified,
            scheduledAtPresent: post.scheduled_at != null,
          }));
          capturePublisherError(new Error(`Publishing consent invalid: ${consentFailureReason}`), {
            operation: 'publisher.consent.validate',
            platform: String(row.platform),
            postId: row.post_id,
            postTargetId: row.id,
            socialAccountId: row.social_account_id,
            workspaceId: row.workspace_id,
            errorCategory: 'invalid_input',
            retryable: false,
          });
          await db.from('post_targets').update({
            status: 'failed',
            next_retry_at: null,
            locked_at: null,
            last_error: message,
            updated_at: new Date().toISOString(),
          }).eq('id', row.id);
          await db.from('publish_logs').insert({ workspace_id: row.workspace_id, post_id: row.post_id, post_target_id: row.id, platform: row.platform, status: 'failed', attempt: row.attempts + 1, response_code: null, error_message: message });
          await db.rpc('finalize_post', { p_post_id: row.post_id });
          stats.failed++;
          return;
        }
      }

      // resolve media (single or carousel)
      const mediaItems: Array<{ url: string; contentType: string; sizeBytes: number }> = [];
      for (const mediaId of (post.media_asset_ids ?? []) as string[]) {
        const asset = assetMap.get(mediaId);
        if (asset) {
          const url = await createPresignedGetUrl({
            accessKeyId: env.TIGRIS_ACCESS_KEY_ID, secretAccessKey: env.TIGRIS_SECRET_ACCESS_KEY,
            bucket: env.TIGRIS_BUCKET, endpoint: env.TIGRIS_ENDPOINT, region: env.TIGRIS_REGION,
            objectKey: asset.object_key, contentType: asset.content_type, expiresIn: 3600,
          });
          mediaItems.push({ url, contentType: asset.content_type, sizeBytes: Number(asset.size_bytes) });
        }
      }
      const media = mediaItems[0] ?? null;

      // refresh token if needed
      let accessToken = '';
      try { accessToken = await decryptToken(acc.encrypted_access_token, env.TOKEN_ENCRYPTION_KEY); } catch { accessToken = ''; }
      const expiresAt = acc.token_expires_at ? new Date(acc.token_expires_at).getTime() : null;
      if (expiresAt && expiresAt <= Date.now() + 5 * 60 * 1000 && acc.encrypted_refresh_token) {
        try {
          const rt = await decryptToken(acc.encrypted_refresh_token, env.TOKEN_ENCRYPTION_KEY);
          const { refreshOAuthToken } = await import('../lib/oauth');
          const refreshed = await refreshOAuthToken(acc.platform, rt, env as any);
          accessToken = refreshed.accessToken;
          await db.from('social_accounts').update({
            encrypted_access_token: await encryptToken(refreshed.accessToken, env.TOKEN_ENCRYPTION_KEY),
            encrypted_refresh_token: refreshed.refreshToken ? await encryptToken(refreshed.refreshToken, env.TOKEN_ENCRYPTION_KEY) : acc.encrypted_refresh_token,
            token_expires_at: refreshed.expiresAt,
            updated_at: new Date().toISOString(),
          }).eq('id', acc.id);
        } catch (e) {
          const code = e && typeof e === 'object' && 'code' in e ? String((e as any).code) : '';
          const status = e && typeof e === 'object' && 'status' in e ? Number((e as any).status) : 0;
          const permanentUserAuthFailure = code === 'oauth_invalid_grant';
          const appConfigFailure = code === 'oauth_invalid_client';
          if (permanentUserAuthFailure) {
            await db.from('social_accounts').update({
              status: 'expired',
              encrypted_access_token: null,
              encrypted_refresh_token: null,
              token_expires_at: null,
              updated_at: new Date().toISOString(),
            }).eq('id', acc.id);
            await failTarget(db, row, 'Akses akun dicabut/kedaluwarsa. Silakan hubungkan ulang akun.');
            stats.failed++;
            return;
          }
          if (appConfigFailure || status === 401 || status === 403) {
            // Could be app config or ambiguous auth response; do not destroy user credentials.
            const retryAt = new Date(Date.now() + 15 * 60_000).toISOString();
            await db.from('post_targets').update({
              status: 'pending',
              next_retry_at: retryAt,
              locked_at: null,
              last_error: 'Autentikasi platform gagal. Cek konfigurasi OAuth atau hubungkan ulang akun jika masalah berlanjut.',
              updated_at: new Date().toISOString(),
            }).eq('id', row.id);
            await db.from('publish_logs').insert({ workspace_id: row.workspace_id, post_id: row.post_id, post_target_id: row.id, platform: row.platform, status: 'deferred', attempt: row.attempts + 1, response_code: status || null, error_message: 'Autentikasi platform gagal. Cek konfigurasi OAuth atau hubungkan ulang akun jika masalah berlanjut.' });
            stats.deferred++;
            return;
          }
          // Transient refresh failure (network/429/5xx/unknown): keep credentials and retry.
          const retryAt = new Date(Date.now() + 5 * 60_000).toISOString();
          await db.from('post_targets').update({
            status: 'pending',
            next_retry_at: retryAt,
            locked_at: null,
            last_error: 'Pembaruan token sementara gagal. Akan dicoba lagi.',
            updated_at: new Date().toISOString(),
          }).eq('id', row.id);
          await db.from('publish_logs').insert({ workspace_id: row.workspace_id, post_id: row.post_id, post_target_id: row.id, platform: row.platform, status: 'deferred', attempt: row.attempts + 1, response_code: status || null, error_message: 'Pembaruan token sementara gagal. Akan dicoba lagi.' });
          stats.deferred++;
          return;
        }
      }

      const dayUtc = utcDayString();
      const dayDate = dayUtc;
      const dailyLimit = getDailyPublishLimit(row.platform as Phase1Platform);
      let slotReserved = false;
      try {
        const { data: reserved, error: reserveErr } = await (db as any).rpc('reserve_daily_publish_slot', {
          p_social_account_id: row.social_account_id,
          p_day_utc: dayDate,
          p_limit: dailyLimit,
        });
        if (reserveErr) throw reserveErr;
        slotReserved = reserved === true;
      } catch (reserveErr) {
        console.error(JSON.stringify({ event: 'publisher.daily_limit.reserve_failed', runId, targetId: row.id, platform: row.platform, error: reserveErr instanceof Error ? reserveErr.message : String(reserveErr) }));
        await db.from('post_targets').update({ status: 'pending', next_retry_at: new Date(Date.now() + 5 * 60000).toISOString(), locked_at: null, last_error: MESSAGES_ID.INTERNAL_ERROR, updated_at: new Date().toISOString() }).eq('id', row.id);
        stats.deferred++;
        return;
      }
      if (!slotReserved) {
        await db.from('post_targets').update({ status: 'pending', next_retry_at: nextUtcMidnight(), locked_at: null, last_error: MESSAGES_ID.DAILY_PUBLISH_LIMIT_REACHED, updated_at: new Date().toISOString() }).eq('id', row.id);
        await db.from('publish_logs').insert({ workspace_id: row.workspace_id, post_id: row.post_id, post_target_id: row.id, platform: row.platform, status: 'deferred', attempt: row.attempts + 1, response_code: null, error_message: MESSAGES_ID.DAILY_PUBLISH_LIMIT_REACHED });
        stats.deferred++;
        return;
      }

      let providerRequestStarted = false;
      try {
        const publisher = getPublisher(row.platform);
        const processingStartedAt = Date.now();
        console.log(JSON.stringify({
          event: 'publisher.target.processing',
          runId,
          correlationId,
          postId: row.post_id,
          targetId: row.id,
          platform: row.platform,
          scheduledAt: post.scheduled_at ?? null,
          scheduledToDispatchMs: post.scheduled_at ? Math.max(0, processingStartedAt - Date.parse(post.scheduled_at)) : null,
        }));
        const { data: marked, error: markProviderStartedError } = await db.from('post_targets')
          .update({ provider_started_at: new Date(processingStartedAt).toISOString(), daily_slot_day_utc: dayDate })
          .eq('id', row.id)
          .eq('status', 'processing')
          .eq('locked_at', row.locked_at)
          .is('provider_started_at', null)
          .select('id').maybeSingle();
        if (markProviderStartedError) throw markProviderStartedError;
        if (!marked) {
          await (db as any).rpc('release_daily_publish_slot', { p_social_account_id: row.social_account_id, p_day_utc: dayDate });
          return;
        }
        providerRequestStarted = true;
        const result = await publisher.publish({
          platform: row.platform,
          accessToken,
          platformAccountId: acc.platform_account_id,
          caption: post.caption,
          options: row.platform_options ?? {},
          media,
          mediaItems,
        });
        const { data: confirmed, error: publishedUpdateError } = await db.rpc('confirm_published_target', {
          p_target_id: row.id,
          p_expected_locked_at: row.locked_at,
          p_external_post_id: result.externalPostId,
        });
        if (publishedUpdateError || !confirmed) {
          console.error(JSON.stringify({ event: 'publisher.provider_confirmation_persist_failed', runId, correlationId, postId: row.post_id, targetId: row.id, platform: row.platform }));
          capturePublisherError(publishedUpdateError ?? new Error('Publishing confirmation did not match an active claim'), {
            operation: 'publisher.persist_provider_confirmation',
            platform: String(row.platform), postId: row.post_id, postTargetId: row.id,
            workspaceId: row.workspace_id, errorCategory: 'unknown', retryable: false,
          });
          if (publishedUpdateError && env.PUBLISHING_QUEUE) {
            try {
              await env.PUBLISHING_QUEUE.send({
                version: 1, kind: 'confirmation', postId: row.post_id, targetId: row.id,
                lockedAt: row.locked_at, externalPostId: result.externalPostId,
                correlationId, acceptedAt: new Date().toISOString(),
              });
            } catch (queueError) {
              console.error(JSON.stringify({ event: 'publisher.confirmation.queue_failed', runId, postId: row.post_id, targetId: row.id, error: queueError instanceof Error ? queueError.message : String(queueError) }));
            }
          }
          return;
        }
        console.log(JSON.stringify({
          event: 'publisher.provider.confirmed',
          runId,
          correlationId,
          postId: row.post_id,
          targetId: row.id,
          platform: row.platform,
          scheduledAt: post.scheduled_at ?? null,
          scheduledToConfirmationMs: post.scheduled_at ? Math.max(0, Date.now() - Date.parse(post.scheduled_at)) : null,
          processingToConfirmationMs: Date.now() - processingStartedAt,
          externalPostId: result.externalPostId,
        }));
        await db.from('publish_logs').insert({ workspace_id: row.workspace_id, post_id: row.post_id, post_target_id: row.id, platform: row.platform, status: 'success', attempt: row.attempts + 1, response_code: 200, error_message: null });
        stats.published++;
      } catch (e: any) {
        const isPublisherError = e instanceof PublisherError;
        const providerCode = isPublisherError ? (e.providerCode ?? e.code) : undefined;
        const providerSubcode = isPublisherError ? e.providerSubcode : undefined;
        const providerType = isPublisherError ? e.providerType : undefined;
        const providerTraceId = isPublisherError ? e.providerTraceId : undefined;
        const errorCategory = isPublisherError ? e.errorCategory : undefined;
        const status = isPublisherError ? e.status : (typeof e?.status === 'number' ? e.status : undefined);
        const ambiguousProviderResult = providerRequestStarted && (status === undefined || status >= 500 ||
          (isPublisherError && ['network', 'timeout', 'provider_unavailable', 'unknown'].includes(String(e.errorCategory))));
        const retryable = providerRequestStarted
          ? isPublisherError && e.retryable && !ambiguousProviderResult
          : true;
        const attempts = row.attempts + 1;
        const baseMessage = String(e?.message ?? 'error');
        const diagnosticMessage = ambiguousProviderResult
          ? 'Hasil publikasi dari platform tidak dapat dipastikan. Periksa akun media sosial sebelum mencoba lagi.'
          : isPublisherError ? baseMessage : formatProviderDiagnostic({
          platform: String(row.platform),
          operation: 'publish',
          httpStatus: status,
          category: 'unknown',
          message: baseMessage,
        });

        console.warn(JSON.stringify({ event: 'publisher.target.error', runId, postId: row.post_id, targetId: row.id, platform: row.platform, attempt: attempts, retryable, deferral: isPublisherError ? e.deferral ?? null : null, code: isPublisherError ? e.code ?? null : null, providerCode: providerCode ?? null, providerSubcode: providerSubcode ?? null, providerTraceId: providerTraceId ?? null, errorCategory: errorCategory ?? null, httpStatus: status ?? null, message: diagnosticMessage }));
        if (ambiguousProviderResult) {
          const { data: resolved, error: resolveError } = await db.rpc('resolve_ambiguous_publish_target', {
            p_target_id: row.id, p_expected_locked_at: row.locked_at, p_error: diagnosticMessage,
          });
          if (resolveError) throw resolveError;
          if (resolved) {
            stats.failed++;
            capturePublisherError(e instanceof Error ? e : new Error(diagnosticMessage), {
              operation: 'publisher.publish_post', platform: String(row.platform), postId: row.post_id,
              postTargetId: row.id, socialAccountId: row.social_account_id, workspaceId: row.workspace_id,
              attempt: attempts, httpStatus: status, errorCategory: 'unknown', retryable: false,
            });
            await db.from('publish_logs').insert({ workspace_id: row.workspace_id, post_id: row.post_id, post_target_id: row.id, platform: row.platform, status: 'failed', attempt: attempts, response_code: status ?? null, error_message: diagnosticMessage });
          }
          return;
        }
        const { error: relErr } = await (db as any).rpc('release_daily_publish_slot', { p_social_account_id: row.social_account_id, p_day_utc: dayDate });
        if (relErr) console.error(JSON.stringify({ event: 'publisher.daily_limit.release_failed', targetId: row.id, error: String(relErr.message ?? relErr) }));

        if (isPublisherError && e.deferral === 'youtube_quota') {
          await db.from('post_targets').update({ status: 'pending', next_retry_at: nextPacificMidnight(), locked_at: null, provider_started_at: null, last_error: diagnosticMessage, updated_at: new Date().toISOString() }).eq('id', row.id);
          await db.from('publish_logs').insert({ workspace_id: row.workspace_id, post_id: row.post_id, post_target_id: row.id, platform: row.platform, status: 'deferred', attempt: attempts, response_code: status ?? null, error_message: diagnosticMessage });
          stats.deferred++;
          return;
        }

        const terminal = ambiguousProviderResult || !(retryable && attempts < 3);
        if (!terminal) {
          const delayMin = BACKOFF_MIN[Math.min(attempts - 1, 2)] ?? 15;
          await db.from('post_targets').update({ status: 'pending', attempts, next_retry_at: new Date(Date.now() + delayMin * 60000).toISOString(), locked_at: null, provider_started_at: null, last_error: diagnosticMessage, updated_at: new Date().toISOString() }).eq('id', row.id);
        } else {
          await db.from('post_targets').update({ status: 'failed', attempts, locked_at: null, provider_started_at: null, last_error: diagnosticMessage, updated_at: new Date().toISOString() }).eq('id', row.id);
          stats.failed++;
          capturePublisherError(e instanceof Error ? e : new Error(diagnosticMessage), {
            operation: 'publisher.publish_post',
            platform: String(row.platform),
            postId: row.post_id,
            postTargetId: row.id,
            socialAccountId: row.social_account_id,
            workspaceId: row.workspace_id,
            attempt: attempts,
            httpStatus: status,
            providerErrorCode: providerCode,
            providerErrorSubcode: providerSubcode,
            providerErrorType: providerType,
            providerTraceId: providerTraceId,
            errorCategory: ambiguousProviderResult ? 'unknown' : errorCategory ?? 'unknown',
            retryable,
          });
        }
        await db.from('publish_logs').insert({ workspace_id: row.workspace_id, post_id: row.post_id, post_target_id: row.id, platform: row.platform, status: terminal ? 'failed' : 'failed', attempt: attempts, response_code: status ?? null, error_message: diagnosticMessage });
      }
    });

    for (const pid of postIds) {
      try {
        await db.rpc('finalize_post', { p_post_id: pid });
      } catch (err) {
        // A relation can be missing for legacy/broken rows; do not let one bad
        // post prevent other claimed targets from being finalized.
        console.error(JSON.stringify({ event: 'publisher.finalize_post.failed', runId, postId: pid, error: err instanceof Error ? err.message : String(err) }));
      }
      try {
        const { data: p } = await db.from('posts').select('status').eq('id', pid).maybeSingle();
        const st = (p as any)?.status as string | undefined;
        const outcome = (st === 'published' || st === 'partial_failed' || st === 'failed')
          ? 'consumed'
          : (st === 'cancelled' ? 'released' : null);
        if (outcome) {
          await db.rpc('finalize_billing_quota_slots_for_post', { p_post_id: pid, p_outcome: outcome });
        }
      } catch (err) {
        console.error(JSON.stringify({ event: 'publisher.finalize_quota.failed', runId, postId: pid, error: err instanceof Error ? err.message : String(err) }));
      }
    }
  }

  if (opts?.maintenance) await reconcileAndSweep(db, env, stats, obs, correlationId);
  console.log(JSON.stringify({ event: 'publisher.run.end', correlationId, durationMs: Date.now() - startedAt, ...stats }));
  return stats;
}

async function failTarget(db: any, row: any, msg: string) {
  await db.from('post_targets').update({ status: 'failed', attempts: row.attempts + 1, locked_at: null, last_error: msg, updated_at: new Date().toISOString() }).eq('id', row.id);
  await db.from('publish_logs').insert({ post_id: row.post_id, post_target_id: row.id, platform: row.platform, status: 'failed', attempt: row.attempts + 1, response_code: 401, error_message: msg });
}

/**
 * Turn a claimed target with a missing post/account relation into a terminal
 * failure so it is never left in `processing` forever. The parent post is
 * finalized by the caller's normal post-finalization pass.
 */
async function abandonTarget(db: any, row: any, msg: string) {
  await db.from('post_targets').update({
    status: 'failed',
    attempts: row.attempts + 1,
    next_retry_at: null,
    locked_at: null,
    last_error: msg,
    updated_at: new Date().toISOString(),
  }).eq('id', row.id);

  try {
    await db.from('publish_logs').insert({
      post_id: row.post_id,
      post_target_id: row.id,
      platform: row.platform,
      status: 'failed',
      attempt: row.attempts + 1,
      response_code: null,
      error_message: msg,
    });
  } catch (err) {
    // A missing parent post cannot satisfy publish_logs.post_id's FK. The
    // target is still terminal; log for operators without aborting the run.
    console.error(JSON.stringify({ event: 'publisher.publish_log.insert_failed', targetId: row.id, postId: row.post_id, platform: row.platform, error: err instanceof Error ? err.message : String(err) }));
  }
}

async function reconcileAndSweep(db: any, env: Env, stats: any, obs?: ServerObservability, correlationId?: string) {
  const staleProviderCutoff = new Date(Date.now() - 20 * 60_000).toISOString();
  const { data: ambiguousRows, error: ambiguousQueryError } = await db.from('post_targets')
    .select('id, post_id, workspace_id, platform, attempts, locked_at')
    .eq('status', 'processing')
    .not('provider_started_at', 'is', null)
    .lt('locked_at', staleProviderCutoff)
    .limit(20);
  if (ambiguousQueryError) {
    console.error(JSON.stringify({ event: 'publisher.stale_claim.recovery_query_failed', correlationId, error: ambiguousQueryError.message }));
  }
  for (const row of ambiguousRows ?? []) {
    const message = 'Hasil publikasi dari platform tidak dapat dipastikan setelah worker berhenti. Periksa akun media sosial sebelum mencoba lagi.';
    const { data: failed, error } = await db.rpc('resolve_ambiguous_publish_target', {
      p_target_id: row.id, p_expected_locked_at: row.locked_at, p_error: message,
    });
    if (error || !failed) continue;

    stats.failed++;
    console.error(JSON.stringify({ event: 'publisher.stale_claim.ambiguous', correlationId, postId: row.post_id, targetId: row.id, platform: row.platform }));
    try {
      obs?.captureException(new Error(message), {
        service: 'postinger-publisher', operation: 'publisher.stale_claim.ambiguous',
        correlationId, postId: row.post_id, postTargetId: row.id, workspaceId: row.workspace_id,
        platform: String(row.platform), errorCategory: 'unknown', retryable: false,
      });
    } catch (captureError) {
      console.warn(JSON.stringify({
        event: 'publisher.observability.capture_failed',
        operation: 'publisher.stale_claim.ambiguous',
        correlationId,
        postId: row.post_id,
        postTargetId: row.id,
        reason: captureError instanceof Error ? captureError.message : String(captureError),
      }));
    }
    await db.rpc('finalize_post', { p_post_id: row.post_id });
    await db.rpc('finalize_billing_quota_slots_for_post', { p_post_id: row.post_id, p_outcome: 'consumed' });
  }

  // reconcile processing posts with all targets terminal
  const { data: processing } = await db.from('posts').select('id').eq('status', 'processing').limit(50);
  for (const p of processing ?? []) {
    const { data: t } = await db.from('post_targets').select('status').eq('post_id', p.id);
    const allTerminal = (t ?? []).length > 0 && (t ?? []).every((x: any) => ['published','failed','cancelled'].includes(x.status));
    if (allTerminal) await db.rpc('finalize_post', { p_post_id: p.id });
  }

  // cleanup media on terminal posts (safe for media reused across posts)
  const { data: terminal } = await db
    .from('posts')
    .select('id, workspace_id, status, finalized_at, failure_notified_at, media_asset_ids')
    .in('status', ['published', 'failed', 'partial_failed', 'cancelled'])
    .limit(50);
  for (const p of terminal ?? []) {
    const mediaIds: string[] = Array.isArray((p as any).media_asset_ids) ? (p as any).media_asset_ids : [];
    if (mediaIds.length > 0) {
      const fin = p.finalized_at ? new Date(p.finalized_at).getTime() : 0;
      const age7d = fin && (Date.now() - fin > 7 * 24 * 3600000);
      const postEligibleForMediaCleanup =
        p.status === 'published' ||
        p.status === 'cancelled' ||
        ((p.status === 'failed' || p.status === 'partial_failed') && age7d);
      if (postEligibleForMediaCleanup) {
        for (const mediaId of mediaIds) {
          const { data: refs, error: refsError } = await db
            .from('posts')
            .select('id, status, finalized_at')
            .eq('workspace_id', (p as any).workspace_id)
            .contains('media_asset_ids', [mediaId])
            .limit(21);
          if (refsError) continue;
          const refRows = (refs ?? []) as any[];

          const hasBlockingRef = refRows.some((r: any) => {
            const st = r.status as string;
            if (st === 'published' || st === 'cancelled') return false;
            if (st === 'failed' || st === 'partial_failed') {
              const refFin = r.finalized_at ? new Date(r.finalized_at).getTime() : 0;
              const refAge7d = refFin && (Date.now() - refFin > 7 * 24 * 3600000);
              return !refAge7d;
            }
            return true; // draft/scheduled/pending_approval/processing or unknown
          });
          if (hasBlockingRef) continue;
          // Fail closed if the result window may be truncated.
          if (refRows.length > 20) continue;

          const { data: media, error: mediaError } = await db
            .from('media_assets')
            .select('id, object_key, status')
            .eq('id', mediaId)
            .eq('workspace_id', (p as any).workspace_id)
            .maybeSingle();
          if (mediaError || !media || (media as any).status !== 'attached') continue;

          const { data: claimed } = await db
            .from('media_assets')
            .update({ status: 'deleting' })
            .eq('id', mediaId)
            .eq('workspace_id', (p as any).workspace_id)
            .eq('status', 'attached')
            .select('id, object_key')
            .maybeSingle();
          if (!claimed) continue;

          const { data: refsAfterClaim, error: refsAfterClaimError } = await db
            .from('posts')
            .select('id, status, finalized_at')
            .eq('workspace_id', (p as any).workspace_id)
            .contains('media_asset_ids', [mediaId])
            .limit(21);
          if (refsAfterClaimError) {
            await db
              .from('media_assets')
              .update({ status: 'attached' })
              .eq('id', mediaId)
              .eq('workspace_id', (p as any).workspace_id)
              .eq('status', 'deleting');
            continue;
          }
          const refsAfterClaimRows = (refsAfterClaim ?? []) as any[];
          const blockedAfterClaim = refsAfterClaimRows.some((r: any) => {
            const st = r.status as string;
            if (st === 'published' || st === 'cancelled') return false;
            if (st === 'failed' || st === 'partial_failed') {
              const refFin = r.finalized_at ? new Date(r.finalized_at).getTime() : 0;
              const refAge7d = refFin && (Date.now() - refFin > 7 * 24 * 3600000);
              return !refAge7d;
            }
            return true;
          });
          if (blockedAfterClaim || refsAfterClaimRows.length > 20) {
            await db
              .from('media_assets')
              .update({ status: 'attached' })
              .eq('id', mediaId)
              .eq('workspace_id', (p as any).workspace_id)
              .eq('status', 'deleting');
            continue;
          }

          try {
            await deleteTigrisObject({
              accessKeyId: env.TIGRIS_ACCESS_KEY_ID,
              secretAccessKey: env.TIGRIS_SECRET_ACCESS_KEY,
              bucket: env.TIGRIS_BUCKET,
              endpoint: env.TIGRIS_ENDPOINT,
              region: env.TIGRIS_REGION,
              objectKey: (claimed as any).object_key,
            });
          } catch {
            continue;
          }
          await db
            .from('media_assets')
            .update({ status: 'deleted' })
            .eq('id', mediaId)
            .eq('workspace_id', (p as any).workspace_id)
            .eq('status', 'deleting');
          stats.cleaned++;
        }
      }
    }
    // failure email once
    if ((p.status === 'failed' || p.status === 'partial_failed') && !p.failure_notified_at) {
      try {
        const { data: prof } = await db.from('posts').select('user_id, profiles(email, full_name)').eq('id', p.id).maybeSingle();
        const email = (prof as any)?.profiles?.email;
        if (email) {
          await sendBrevoEmail({ apiKey: env.BREVO_API_KEY, senderEmail: env.BREVO_SENDER_EMAIL, senderName: env.BREVO_SENDER_NAME, toEmail: email, subject: 'Postingan gagal dipublikasikan', templateName: 'post_failed', htmlContent: `<p>Postingan Anda gagal dipublikasikan. Silakan cek dashboard.</p>`, supabaseAdmin: db });
          await db.from('posts').update({ failure_notified_at: new Date().toISOString() }).eq('id', p.id);
        }
      } catch {}
    }
  }

  // prune pending social accounts and media > 24h. Delete the object before
  // releasing its reservation so failed storage cleanup is retried next run.
  const cutoff = new Date(Date.now() - 24 * 3600000).toISOString();
  await db.from('social_accounts').delete().eq('status', 'pending').lt('created_at', cutoff);
  const { data: staleMedia } = await db
    .from('media_assets')
    .select('id, object_key')
    .in('status', ['pending', 'deleting'])
    .lt('created_at', cutoff)
    .limit(100);
  for (const media of staleMedia ?? []) {
    const { data: claimed, error: claimError } = await db
      .from('media_assets')
      .update({ status: 'deleting' })
      .eq('id', media.id)
      .in('status', ['pending', 'deleting'])
      .select('id, object_key, workspace_id')
      .maybeSingle();
    if (claimError || !claimed) continue;

    // Never delete an object still referenced by any post.
    const { data: refs, error: refsError } = await db
      .from('posts')
      .select('id')
      .eq('workspace_id', (claimed as any).workspace_id)
      .contains('media_asset_ids', [(claimed as any).id])
      .limit(1);
    if (refsError) continue;
    if ((refs ?? []).length > 0) {
      await db
        .from('media_assets')
        .update({ status: 'attached' })
        .eq('id', (claimed as any).id)
        .eq('status', 'deleting');
      continue;
    }

    try {
      await deleteTigrisObject({ accessKeyId: env.TIGRIS_ACCESS_KEY_ID, secretAccessKey: env.TIGRIS_SECRET_ACCESS_KEY, bucket: env.TIGRIS_BUCKET, endpoint: env.TIGRIS_ENDPOINT, region: env.TIGRIS_REGION, objectKey: claimed.object_key });
    } catch (error) {
      console.error(JSON.stringify({ event: 'publisher.pending_media.cleanup_failed', mediaId: media.id, error: error instanceof Error ? error.message : String(error) }));
      continue;
    }
    const { error: deleteError } = await db.from('media_assets').delete().eq('id', media.id).eq('status', 'deleting');
    if (!deleteError) stats.cleaned++;
  }
}
