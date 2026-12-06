import { Hono } from 'hono';
import { MESSAGES_ID, PHASE1_PLATFORMS, FREE_TIER_QUOTAS, DAILY_PUBLISH_LIMITS, type Phase1Platform } from '@postinger/shared';
import { encryptToken, decryptToken } from '../lib/crypto';
import { authMiddleware } from '../middleware/auth';
import { workspaceMiddleware } from '../lib/workspace';
import { userRateLimit } from '../middleware/rate-limit';
import { createSupabaseAdmin } from '@postinger/db';
import {
  buildOAuthUrl,
  exchangeOAuthCode,
  discoverAccounts,
  generateCodeVerifier,
  codeChallengeS256,
  listPinterestBoards,
  type OAuthTokens,
} from '../lib/oauth';
import { fetchTikTokCreatorInfo } from '../lib/tiktok-creator-info';
import { encodeOAuthState, decodeOAuthState, type OAuthStatePayload } from '../lib/oauth-state';
import { DB_ERROR_CODES, isDbError } from '../lib/db-errors';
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
  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');
  const status = c.req.query('status');
  const group = c.req.query('group');

  let q = supabaseUser
    .from('social_accounts')
    .select('id, platform, platform_account_id, account_name, avatar_url, status, token_expires_at, created_at, updated_at, pending_group_id')
    .eq('workspace_id', workspace.id);

  if (status === 'pending' && group) {
    q = q.eq('status', 'pending').eq('pending_group_id', group);
  } else {
    q = q.in('status', ['connected', 'expired', 'error']);
  }

  const { data, error } = await q.order('created_at', { ascending: false });
  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);

  const accounts = data ?? [];
  const dayStart = new Date();
  dayStart.setUTCHours(0,0,0,0);
  const dayEnd = new Date(dayStart); dayEnd.setUTCDate(dayEnd.getUTCDate()+1);
  const ids = accounts.map((a: any) => a.id);
  let usageByAccount: Record<string, number> = {};
  if (ids.length > 0) {
    const { data: targets } = await supabaseUser
      .from('post_targets')
      .select('social_account_id')
      .in('social_account_id', ids)
      .eq('status', 'published')
      .gte('published_at', dayStart.toISOString())
      .lt('published_at', dayEnd.toISOString());
    for (const t of (targets ?? []) as any[]) {
      usageByAccount[t.social_account_id] = (usageByAccount[t.social_account_id] ?? 0) + 1;
    }
  }
  const dailyLimits = DAILY_PUBLISH_LIMITS as Record<string, number>;
  const enriched = accounts.map((a: any) => ({
    ...a,
    daily_published_today: usageByAccount[a.id] ?? 0,
    daily_publish_limit: dailyLimits[a.platform] ?? null,
  }));
  return c.json({ accounts: enriched });
});

// GET /connect/:platform - returns OAuth URL
socialAccountRoutes.get('/connect/:platform', authMiddleware, workspaceMiddleware, userRateLimit('oauth:connect', 10, 60_000), async (c) => {
  const platform = parsePlatform(c);
  if (!platform) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');
  const env = c.env;

  const { data: active, error } = await supabaseUser
    .from('social_accounts')
    .select('id')
    .eq('workspace_id', workspace.id)
    .eq('platform', platform)
    .in('status', ['connected', 'expired', 'error']);

  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  if ((active?.length ?? 0) >= FREE_TIER_QUOTAS.maxAccountsPerPlatform) {
    return c.json({ error: MESSAGES_ID.QUOTA_ACCOUNTS_EXCEEDED }, 409);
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
    updated_at: now,
  })));

  // Single group id for multi-candidate case
  if (rows.length > 1) {
    const groupId = crypto.randomUUID();
    for (const r of rows) r.pending_group_id = groupId;
  }

  // Check quota before activating single candidate
  if (rows.length === 1) {
    const { data: active, error: quotaErr } = await supabaseAdmin
      .from('social_accounts')
      .select('id')
      .eq('workspace_id', workspaceId)
      .eq('platform', platform)
      .in('status', ['connected', 'expired', 'error']);
    if (quotaErr) return appRedirect(env, { error: 'oauth_exchange_failed' });
    if ((active?.length ?? 0) >= FREE_TIER_QUOTAS.maxAccountsPerPlatform) {
      return appRedirect(env, { error: 'quota_exceeded' });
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

  const { data: active, error: quotaErr } = await supabaseAdmin
    .from('social_accounts')
    .select('id')
    .eq('workspace_id', workspace.id)
    .eq('platform', candidate.platform)
    .in('status', ['connected', 'expired', 'error']);
  if (quotaErr) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  if ((active?.length ?? 0) >= FREE_TIER_QUOTAS.maxAccountsPerPlatform) {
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

// DELETE /:id - soft revoke
socialAccountRoutes.delete('/:id', authMiddleware, workspaceMiddleware, async (c) => {
  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseAdmin = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);
  const id = c.req.param('id');

  const { data: account } = await supabaseAdmin
    .from('social_accounts')
    .select('id, user_id')
    .eq('id', id)
    .eq('workspace_id', workspace.id)
    .maybeSingle();

  if (!account) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 404);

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
