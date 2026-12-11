import { Hono } from 'hono';
import { MESSAGES_ID, PHASE1_PLATFORMS, getPlanDefinition, isPlatformAvailable, type Phase1Platform } from '@postinger/shared';
import { encryptToken, decryptToken } from '../lib/crypto';
import { authMiddleware } from '../middleware/auth';
import { createYouTubeUserInitiatedDeletion } from '../cron/youtube-auth';
import { workspaceMiddleware } from '../lib/workspace';
import { userRateLimit } from '../middleware/rate-limit';
import { createSupabaseAdmin } from '@postinger/db';
import {
  buildOAuthUrl,
  exchangeOAuthCode,
  discoverAccounts,
  diagnoseMetaAccountDiscovery,
  generateCodeVerifier,
  codeChallengeS256,
  listPinterestBoards,
  META_ME_ENDPOINT,
  type OAuthTokens,
} from '../lib/oauth';
import { fetchTikTokCreatorInfo } from '../lib/tiktok-creator-info';
import { encodeOAuthState, decodeOAuthState, type OAuthStatePayload } from '../lib/oauth-state';
import { DB_ERROR_CODES, isDbError } from '../lib/db-errors';
import {
  getWorkspacePlan,
  listActiveSocialAccounts,
  loadWorkspacePlanLimits,
} from '../lib/plans';
import { listWorkspaceAccounts } from '../services/accounts';
import type { AppEnv } from '../types';

export const socialAccountRoutes = new Hono<AppEnv>();

function parsePlatform(c: any): Phase1Platform | null {
  const p = String(c.req.param('platform') ?? '').toLowerCase();
  return PHASE1_PLATFORMS.includes(p as Phase1Platform) ? (p as Phase1Platform) : null;
}

function oauthRedirectUri(env: AppEnv['Bindings'], requestUrl: string, platform: Phase1Platform): string {
  const base = (env.API_PUBLIC_URL || new URL(requestUrl).origin).replace(/\/+$/, '');
  return `${base}/v1/social-accounts/callback/${platform}`;
}

// GET / - list accounts (safe fields only)
socialAccountRoutes.get('/', authMiddleware, workspaceMiddleware, async (c) => {
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');
  const result = await listWorkspaceAccounts({
    db: supabaseUser,
    workspaceId: workspace.id,
    status: c.req.query('status') ?? null,
    group: c.req.query('group') ?? null,
  });

  if (!result.ok) {
    return c.json({ error: result.message }, result.status as any);
  }
  return c.json({ accounts: result.accounts });
});

// GET /connect/:platform - returns OAuth URL
socialAccountRoutes.get('/connect/:platform', authMiddleware, workspaceMiddleware, userRateLimit('oauth:connect', 10, 60_000), async (c) => {
  const platform = parsePlatform(c);
  if (!platform) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  if (!['youtube', 'tiktok'].includes(platform) && !isPlatformAvailable(platform)) {
    return c.json({ error: MESSAGES_ID.PLATFORM_UNAVAILABLE }, 409);
  }
  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');
  const env = c.env;

  const planResult = {
    ok: true as const,
    limits: getPlanDefinition(getWorkspacePlan(workspace)),
    billingAccountId: workspace.billingAccountId ?? null,
  };
  const limits = planResult.limits;
  const reconnectAccountId = c.req.query('reconnectAccountId')?.trim() || null;

  let activeAccounts;
  try {
    activeAccounts = await listActiveSocialAccounts(supabaseUser, workspace.id, planResult.billingAccountId);
  } catch {
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }

  const platformCount = activeAccounts.accounts.filter((acc) => acc.platform === platform).length;
  if (platformCount >= limits.maxSocialAccountsPerPlatform) {
    const canReconnect = activeAccounts.accounts.some((acc) => {
      if (acc.platform !== platform) return false;
      if (acc.user_id != null && acc.user_id !== user.id) return false;
      if (reconnectAccountId && acc.id === reconnectAccountId) {
        return acc.status === 'connected' || acc.status === 'expired' || acc.status === 'error';
      }
      return acc.status === 'expired' || acc.status === 'error';
    });
    if (!canReconnect) {
      return c.json({ error: MESSAGES_ID.QUOTA_SOCIAL_PLATFORM_EXCEEDED }, 409);
    }
  }

  if (activeAccounts.count >= limits.maxSocialAccounts) {
    const canReconnect = activeAccounts.accounts.some((acc) => {
      if (acc.platform !== platform) return false;
      if (acc.user_id != null && acc.user_id !== user.id) return false;
      if (reconnectAccountId && acc.id === reconnectAccountId) {
        return acc.status === 'connected' || acc.status === 'expired' || acc.status === 'error';
      }
      return acc.status === 'expired' || acc.status === 'error';
    });

    if (!canReconnect) {
      return c.json({ error: MESSAGES_ID.QUOTA_ACCOUNTS_EXCEEDED }, 409);
    }
  }

  const nonce = crypto.randomUUID();
  const exp = Date.now() + 10 * 60 * 1000;
  const payload: OAuthStatePayload = { purpose: 'oauth_state', userId: user.id, workspaceId: workspace.id, platform, exp, nonce };

  let codeVerifier: string | undefined;
  if (platform === 'tiktok') {
    codeVerifier = generateCodeVerifier();
    payload.codeVerifier = codeVerifier;
  }

  const state = await encodeOAuthState(payload, env.TOKEN_ENCRYPTION_KEY);
  const redirectUri = oauthRedirectUri(env, c.req.url, platform);
  const url = await buildOAuthUrl(platform, state, env as unknown as Record<string, string>, redirectUri, codeVerifier);

  return c.json({ url });
});

function appRedirect(env: AppEnv['Bindings'], params: Record<string, string>): Response {
  const base = env.FRONTEND_APP_URL ?? 'https://app.postinger.id';
  const u = new URL('/accounts', base);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return Response.redirect(u.toString(), 302);
}

// GET /callback/:platform - public OAuth callback
socialAccountRoutes.get('/callback/:platform', async (c) => {
  const platform = parsePlatform(c);
  if (!platform) return appRedirect(c.env, { error: 'oauth_state_invalid' });
  if (!['youtube', 'tiktok'].includes(platform) && !isPlatformAvailable(platform)) return appRedirect(c.env, { error: 'platform_unavailable' });
  const env = c.env;
  const errorParam = c.req.query('error');
  if (errorParam) {
    return appRedirect(env, { error: 'oauth_denied' });
  }

  const code = c.req.query('code');
  const stateRaw = c.req.query('state');
  if (!code || !stateRaw) {
    return appRedirect(env, { error: 'oauth_state_invalid' });
  }

  const state = await decodeOAuthState(stateRaw, env.TOKEN_ENCRYPTION_KEY);
  if (!state || state.platform !== platform) {
    return appRedirect(env, { error: 'oauth_state_invalid' });
  }

  const supabaseAdmin = createSupabaseAdmin(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
  const redirectUri = oauthRedirectUri(env, c.req.url, platform);

  let tokens: OAuthTokens;
  try {
    tokens = await exchangeOAuthCode(platform, code, env as unknown as Record<string, string>, redirectUri, state.codeVerifier);
  } catch {
    return appRedirect(env, { error: 'oauth_exchange_failed' });
  }

  let candidates;
  try {
    candidates = await discoverAccounts(platform, tokens, env as unknown as Record<string, string>);
  } catch {
    return appRedirect(env, { error: 'oauth_exchange_failed' });
  }

  if (!candidates || candidates.length === 0) {
    if (platform === 'facebook' || platform === 'instagram') {
      try {
        const diagnostics = await diagnoseMetaAccountDiscovery(platform, tokens, env as unknown as Record<string, string>);
        console.warn('[oauth][meta] no_accounts', {
          platform,
          workspaceId: state.workspaceId ?? null,
          userIdPresent: diagnostics.userIdPresent,
          permissions: diagnostics.permissions,
          granularScopes: diagnostics.granularScopes,
          candidatesReturned: diagnostics.candidatesReturned,
          candidatesUsable: diagnostics.candidatesUsable,
          candidatesMissingId: diagnostics.candidatesMissingId,
          candidatesMissingToken: diagnostics.candidatesMissingToken,
        });
      } catch {
        console.warn('[oauth][meta] no_accounts diagnostics failed', { platform });
      }
    }
    return appRedirect(env, { error: 'no_accounts' });
  }

  // Resolve workspace (from signed state, or fallback to user's personal/active workspace)
  let workspaceId = state.workspaceId ?? null;
  if (!workspaceId) {
    const { data: profile } = await supabaseAdmin.from('profiles').select('active_workspace_id').eq('id', state.userId).maybeSingle();
    workspaceId = (profile as any)?.active_workspace_id ?? null;
  }
  if (!workspaceId) {
    const { data: ws } = await supabaseAdmin.from('workspaces').select('id').eq('owner_user_id', state.userId).eq('is_personal', true).maybeSingle();
    workspaceId = (ws as any)?.id ?? null;
  }
  if (!workspaceId) return appRedirect(env, { error: 'oauth_exchange_failed' });

  let providerAuthorizingUserId: string | null = null;
  let providerApp: string | null = null;
  if (platform === 'facebook' || platform === 'instagram') {
    providerApp = 'meta';
    try {
      const meRes = await fetch(`${META_ME_ENDPOINT}?fields=id&access_token=${encodeURIComponent(tokens.accessToken)}`);
      const meBody = await meRes.json().catch(() => null) as any;
      if (meRes.ok && meBody && typeof meBody.id === 'string') providerAuthorizingUserId = meBody.id;
    } catch {
      // Leave null for legacy-safe handling; callback can still proceed.
    }
  } else if (platform === 'threads') {
    providerApp = 'threads';
    // Threads /me id is the authorizing Threads user id; candidates already contain it.
    providerAuthorizingUserId = candidates[0]?.platformAccountId ?? null;
  }

  const now = new Date().toISOString();
  const rows = await Promise.all(candidates.map(async (cand) => ({
    user_id: state.userId,
    workspace_id: workspaceId,
    platform,
    platform_account_id: cand.platformAccountId,
    account_name: cand.accountName,
    avatar_url: cand.avatarUrl,
    status: (candidates.length === 1 ? 'connected' : 'pending') as 'connected' | 'pending',
    pending_group_id: candidates.length === 1 ? null : crypto.randomUUID(),
    encrypted_access_token: await encryptToken(cand.accessToken, env.TOKEN_ENCRYPTION_KEY),
    encrypted_refresh_token: cand.refreshToken ? await encryptToken(cand.refreshToken, env.TOKEN_ENCRYPTION_KEY) : null,
    token_expires_at: cand.expiresAt,
    provider_app: providerApp,
    provider_authorizing_user_id: providerAuthorizingUserId,
    updated_at: now,
  })));

  // Single group id for multi-candidate case
  if (rows.length > 1) {
    const groupId = crypto.randomUUID();
    for (const r of rows) r.pending_group_id = groupId;
  }

  // Check quota before activating single candidate (allow reconnecting an existing active/expired/error account)
  if (rows.length === 1) {
    const planResult = await loadWorkspacePlanLimits(supabaseAdmin, workspaceId);
    if (!planResult.ok) {
      return appRedirect(env, { error: 'oauth_exchange_failed' });
    }

    let activeAccounts;
    try {
      activeAccounts = await listActiveSocialAccounts(supabaseAdmin, workspaceId, planResult.billingAccountId);
    } catch {
      return appRedirect(env, { error: 'oauth_exchange_failed' });
    }

    const target = rows[0];
    const isReconnectingExisting = activeAccounts.accounts.some(
      (acc) =>
        acc.platform === platform &&
        acc.platform_account_id === target.platform_account_id &&
        (acc.user_id == null || acc.user_id === state.userId)
    );

    if (!isReconnectingExisting) {
      const platformCount = activeAccounts.accounts.filter(
        (acc) => acc.platform === platform && acc.platform_account_id !== target.platform_account_id
      ).length;
      if (platformCount >= planResult.limits.maxSocialAccountsPerPlatform) {
        return appRedirect(env, { error: 'quota_exceeded' });
      }
      if (activeAccounts.count >= planResult.limits.maxSocialAccounts) {
        return appRedirect(env, { error: 'quota_exceeded' });
      }
    }
  }

  const { error: upsertError } = await supabaseAdmin
    .from('social_accounts')
    .upsert(rows, { onConflict: 'user_id,platform,platform_account_id' });

  if (upsertError) {
    if (isDbError(upsertError, DB_ERROR_CODES.SOCIAL_ACCOUNT_ACTIVE)) {
      return appRedirect(env, { error: 'quota_exceeded' });
    }
    return appRedirect(env, { error: 'oauth_exchange_failed' });
  }

  if (rows.length === 1) {
    return appRedirect(env, { connected: platform });
  }
  return appRedirect(env, { connect_group: rows[0].pending_group_id as string });
});

// POST /:id/activate - activate a pending candidate
socialAccountRoutes.post('/:id/activate', authMiddleware, workspaceMiddleware, async (c) => {
  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseAdmin = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);
  const id = c.req.param('id');

  const { data: candidate, error: fetchError } = await supabaseAdmin
    .from('social_accounts')
    .select('id, user_id, platform, pending_group_id, status')
    .eq('id', id)
    .eq('workspace_id', workspace.id)
    .maybeSingle();

  if (fetchError) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  if (!candidate || candidate.status !== 'pending') {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 404);
  }

  const limits = getPlanDefinition(getWorkspacePlan(workspace));
  const billingAccountId = workspace.billingAccountId ?? null;
  let activeAccounts;
  try {
    activeAccounts = await listActiveSocialAccounts(supabaseAdmin, workspace.id, billingAccountId);
  } catch {
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }
  const platformCount = activeAccounts.accounts.filter((acc) => acc.platform === candidate.platform).length;
  if (platformCount >= limits.maxSocialAccountsPerPlatform) {
    return c.json({ error: MESSAGES_ID.QUOTA_SOCIAL_PLATFORM_EXCEEDED }, 409);
  }
  if (activeAccounts.count >= limits.maxSocialAccounts) {
    return c.json({ error: MESSAGES_ID.QUOTA_ACCOUNTS_EXCEEDED }, 409);
  }

  const { data: updated, error: updateError } = await supabaseAdmin
    .from('social_accounts')
    .update({ status: 'connected', pending_group_id: null, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('id, platform, platform_account_id, account_name, avatar_url, status, token_expires_at, created_at, updated_at')
    .single();

  if (updateError || !updated) {
    if (isDbError(updateError, DB_ERROR_CODES.SOCIAL_ACCOUNT_ACTIVE)) {
      return c.json({ error: MESSAGES_ID.QUOTA_ACCOUNTS_EXCEEDED }, 409);
    }
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }

  if (candidate.pending_group_id) {
    await supabaseAdmin
      .from('social_accounts')
      .delete()
      .eq('pending_group_id', candidate.pending_group_id)
      .eq('status', 'pending')
      .neq('id', id);
  }

  return c.json({ account: updated });
});

// GET /:id/pinterest-boards - list boards for a connected Pinterest account
socialAccountRoutes.get('/:id/pinterest-boards', authMiddleware, workspaceMiddleware, async (c) => {
  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseAdmin = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);
  const id = c.req.param('id');
  const { data: account } = await supabaseAdmin
    .from('social_accounts')
    .select('id, user_id, platform, status, encrypted_access_token')
    .eq('id', id)
    .eq('workspace_id', workspace.id)
    .maybeSingle();
  if (!account) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 404);
  if (account.platform !== 'pinterest' || account.status !== 'connected') {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  }
  if (!account.encrypted_access_token) return c.json({ error: MESSAGES_ID.OAUTH_FAILED }, 400);
  try {
    const token = await decryptToken(account.encrypted_access_token, c.env.TOKEN_ENCRYPTION_KEY);
    const boards = await listPinterestBoards(token);
    return c.json({ boards });
  } catch {
    return c.json({ error: MESSAGES_ID.OAUTH_FAILED }, 502);
  }
});

// GET /:id/tiktok-creator-info - fetch TikTok creator posting constraints
socialAccountRoutes.get('/:id/tiktok-creator-info', authMiddleware, workspaceMiddleware, async (c) => {
  const workspace = c.get('workspace');
  const supabaseAdmin = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);
  const id = c.req.param('id');
  const { data: account } = await supabaseAdmin
    .from('social_accounts')
    .select('id, user_id, platform, status, encrypted_access_token')
    .eq('id', id)
    .eq('workspace_id', workspace.id)
    .maybeSingle();
  if (!account) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 404);
  if (account.platform !== 'tiktok' || account.status !== 'connected') {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  }
  if (!account.encrypted_access_token) return c.json({ error: MESSAGES_ID.OAUTH_FAILED }, 400);
  try {
    const token = await decryptToken(account.encrypted_access_token, c.env.TOKEN_ENCRYPTION_KEY);
    const info = await fetchTikTokCreatorInfo(token);
    return c.json(info);
  } catch {
    return c.json({ error: MESSAGES_ID.OAUTH_FAILED }, 502);
  }
});

async function revokeProviderTokenBestEffort(params: {
  platform: string;
  accessToken: string | null;
  refreshToken: string | null;
}): Promise<void> {
  const token = params.refreshToken || params.accessToken;
  if (!token) return;
  try {
    if (params.platform === 'youtube') {
      // Google OAuth revocation (used by YouTube/Google connection).
      await fetch('https://oauth2.googleapis.com/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token }),
      });
    }
  } catch {
    // Best-effort: local disconnect must still succeed.
  }
}

// DELETE /:id - soft revoke
socialAccountRoutes.delete('/:id', authMiddleware, workspaceMiddleware, async (c) => {
  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseAdmin = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);
  const id = c.req.param('id');

  const { data: account } = await supabaseAdmin
    .from('social_accounts')
    .select('id, user_id, platform, platform_account_id, encrypted_access_token, encrypted_refresh_token, token_expires_at')
    .eq('id', id)
    .eq('workspace_id', workspace.id)
    .maybeSingle();

  if (!account) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 404);

  if (account.platform === 'youtube') {
    await createYouTubeUserInitiatedDeletion(supabaseAdmin as any, c.env as any, {
      id: account.id,
      platform_account_id: account.platform_account_id,
      encrypted_access_token: account.encrypted_access_token,
      encrypted_refresh_token: account.encrypted_refresh_token,
      token_expires_at: account.token_expires_at,
    });
    return c.json({ ok: true });
  }

  const { data: busy, error: busyErr } = await supabaseAdmin
    .from('post_targets')
    .select('id')
    .eq('social_account_id', id)
    .in('status', ['pending', 'processing'])
    .limit(1);
  if (busyErr) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  if (busy && busy.length > 0) {
    return c.json({ error: MESSAGES_ID.ACCOUNT_IN_USE }, 409);
  }

  let accessToken: string | null = null;
  let refreshToken: string | null = null;
  try {
    if (account.encrypted_access_token) {
      accessToken = await decryptToken(account.encrypted_access_token, c.env.TOKEN_ENCRYPTION_KEY);
    }
    if (account.encrypted_refresh_token) {
      refreshToken = await decryptToken(account.encrypted_refresh_token, c.env.TOKEN_ENCRYPTION_KEY);
    }
  } catch {
    // Continue with local revoke even if token decryption fails.
  }

  await revokeProviderTokenBestEffort({
    platform: account.platform,
    accessToken,
    refreshToken,
  });

  const { error } = await supabaseAdmin
    .from('social_accounts')
    .update({
      status: 'revoked',
      encrypted_access_token: null,
      encrypted_refresh_token: null,
      token_expires_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .eq('workspace_id', workspace.id);

  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  return c.json({ ok: true });
});
