import { createSupabaseAdmin } from '@postinger/db';
import { ANALYTICS_SYNC_COOLDOWN_MS, MESSAGES_ID, type Platform } from '@postinger/shared';
import { decryptToken, encryptToken } from '../lib/crypto';
import { refreshOAuthToken } from '../lib/oauth';
import { AnalyticsFetchError, getAnalyticsFetcher } from '../analytics';
import type { Env } from '../types';

export interface AnalyticsSyncStats { synced: number; permissionRequired: number; unavailable: number; failed: number; }

export async function syncWorkspaceAnalytics(env: Env, opts: { workspaceId?: string; limit?: number; force?: boolean } = {}): Promise<AnalyticsSyncStats> {
  const db = createSupabaseAdmin(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
  const stats: AnalyticsSyncStats = { synced: 0, permissionRequired: 0, unavailable: 0, failed: 0 };
  const limit = Math.min(opts.limit ?? 20, 20);
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  let query = db.from('post_targets')
    .select('id, post_id, workspace_id, social_account_id, platform, external_post_id, published_at, social_accounts(id, platform_account_id, encrypted_access_token, encrypted_refresh_token, token_expires_at)')
    .eq('status', 'published')
    .not('external_post_id', 'is', null)
    .gte('published_at', since)
    .order('published_at', { ascending: false })
    .limit(100);
  if (opts.workspaceId) query = query.eq('workspace_id', opts.workspaceId);
  const { data: targets, error } = await query;
  if (error) throw error;

  const rows = (targets ?? []) as any[];
  const ids = rows.map((target) => target.id);
  const analyticsByTarget = new Map<string, { fetched_at: string | null; updated_at: string | null }>();
  if (ids.length > 0) {
    const { data: analyticsRows } = await db.from('post_target_analytics').select('post_target_id, fetched_at, updated_at').in('post_target_id', ids);
    for (const row of (analyticsRows ?? []) as any[]) {
      analyticsByTarget.set(row.post_target_id, { fetched_at: row.fetched_at ?? null, updated_at: row.updated_at ?? null });
    }
  }

  const recentCutoff = Date.now() - 60 * 60 * 1000;
  const isManual = Boolean(opts.force || opts.workspaceId);
  const selected = rows
    .filter((target) => {
      if (isManual) return true;
      const existing = analyticsByTarget.get(target.id);
      const syncedAt = existing?.fetched_at ?? existing?.updated_at;
      if (!syncedAt) return true;
      return new Date(syncedAt).getTime() < recentCutoff;
    })
    .sort((a, b) => {
      const aRow = analyticsByTarget.get(a.id);
      const bRow = analyticsByTarget.get(b.id);
      const aSynced = aRow?.fetched_at ?? aRow?.updated_at ?? null;
      const bSynced = bRow?.fetched_at ?? bRow?.updated_at ?? null;
      if (!aSynced && bSynced) return -1;
      if (aSynced && !bSynced) return 1;
      if (!aSynced || !bSynced) return 0;
      return new Date(aSynced).getTime() - new Date(bSynced).getTime();
    })
    .slice(0, limit);

  for (const target of selected) {
    const account = Array.isArray(target.social_accounts) ? target.social_accounts[0] : target.social_accounts;
    const base = { post_target_id: target.id, post_id: target.post_id, workspace_id: target.workspace_id, social_account_id: target.social_account_id, platform: target.platform as Platform, raw_metrics: {} };
    if (!target.external_post_id || String(target.external_post_id).startsWith('demo-')) {
      await db.from('post_target_analytics').upsert({ ...base, sync_status: 'unavailable', last_error: 'ID media publik tidak tersedia.', fetched_at: null, updated_at: new Date().toISOString() });
      stats.unavailable++;
      continue;
    }
    try {
      let accessToken = await decryptToken(account?.encrypted_access_token ?? '', env.TOKEN_ENCRYPTION_KEY);
      const expiresAt = account?.token_expires_at ? new Date(account.token_expires_at).getTime() : null;
      if (expiresAt && expiresAt <= Date.now() + 5 * 60 * 1000 && account?.encrypted_refresh_token) {
        const refreshToken = await decryptToken(account.encrypted_refresh_token, env.TOKEN_ENCRYPTION_KEY);
        const refreshed = await refreshOAuthToken(target.platform as Platform, refreshToken, env);
        accessToken = refreshed.accessToken;
        await db.from('social_accounts').update({ encrypted_access_token: await encryptToken(refreshed.accessToken, env.TOKEN_ENCRYPTION_KEY), encrypted_refresh_token: refreshed.refreshToken ? await encryptToken(refreshed.refreshToken, env.TOKEN_ENCRYPTION_KEY) : account.encrypted_refresh_token, token_expires_at: refreshed.expiresAt, updated_at: new Date().toISOString() }).eq('id', account.id);
      }
      const result = await getAnalyticsFetcher(target.platform as Platform)({ platform: target.platform as Platform, accessToken, platformAccountId: account?.platform_account_id ?? '', externalPostId: String(target.external_post_id), publishedAt: target.published_at });
      await db.from('post_target_analytics').upsert({ ...base, ...result.metrics, raw_metrics: result.raw, sync_status: 'ok', last_error: null, fetched_at: new Date().toISOString(), updated_at: new Date().toISOString() });
      stats.synced++;
    } catch (error) {
      const analyticsError = error instanceof AnalyticsFetchError ? error : null;
      const status = analyticsError?.code === 'permission_required' ? 'permission_required' : analyticsError?.code === 'unavailable' ? 'unavailable' : 'error';
      await db.from('post_target_analytics').upsert({ ...base, sync_status: status, last_error: status === 'permission_required' ? MESSAGES_ID.ANALYTICS_PERMISSION_REQUIRED : analyticsError?.code === 'unavailable' ? 'Media publik tidak tersedia.' : 'Sinkronisasi analitik gagal.', fetched_at: null, updated_at: new Date().toISOString() });
      if (status === 'permission_required') stats.permissionRequired++;
      else if (status === 'unavailable') stats.unavailable++;
      else stats.failed++;
    }
  }
  return stats;
}

export { ANALYTICS_SYNC_COOLDOWN_MS };
