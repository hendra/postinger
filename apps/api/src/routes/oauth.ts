import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { createSupabaseAdmin, type TypedSupabaseClient } from '@jadwaloka/db';
import { hashAgentToken, isValidScope, normalizeScopes } from '../lib/agent-tokens';
import { recordWorkspaceAudit } from '../lib/audit';
import {
  AGENT_TOKEN_SCOPES,
  OAUTH_AUTH_REQ_PURPOSE,
  OAUTH_AUTH_REQ_TTL_MS,
  decodeOAuthAuthReq,
  encodeOAuthAuthReq,
  generateOAuthAccessToken,
  generateOAuthClientId,
  generateOAuthClientSecret,
  generateOAuthCode,
  generateOAuthRefreshToken,
  isValidRedirectUri,
  resolveApiPublicUrl,
  verifyPkceS256,
} from '../lib/mcp-oauth';
import { checkRateLimit, pruneRateLimitBuckets, rateLimitKey } from '../lib/rate-limit';
import { authMiddleware } from '../middleware/auth';
import type { AgentTokenScope, AppEnv, WorkspaceRole } from '../types';

const DCR_RATE_LIMIT = 20;
const DCR_RATE_WINDOW_MS = 60_000;
const TOKEN_RATE_LIMIT = 60;
const TOKEN_RATE_WINDOW_MS = 60_000;
const UNUSED_CLIENT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const AUTH_CODE_TTL_MS = 10 * 60 * 1000;
const ACCESS_TOKEN_TTL_SEC = 3600;
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const registerClientSchema = z.object({
  client_name: z.string().trim().min(1).max(120).optional(),
  redirect_uris: z
    .array(z.string().min(1).max(2048))
    .min(1, 'At least one redirect_uri is required')
    .max(10, 'At most 10 redirect_uris are allowed')
    .superRefine((uris, ctx) => {
      for (const uri of uris) {
        if (!isValidRedirectUri(uri)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Invalid redirect_uri: ${uri}`,
          });
        }
      }
    }),
  token_endpoint_auth_method: z.enum(['none', 'client_secret_post']).default('none'),
  grant_types: z
    .array(z.enum(['authorization_code', 'refresh_token']))
    .min(1)
    .max(2)
    .default(['authorization_code', 'refresh_token']),
  response_types: z.array(z.literal('code')).length(1).default(['code']),
  scope: z
    .string()
    .optional()
    .superRefine((val, ctx) => {
      if (val === undefined) return;
      const parts = val.trim().split(/\s+/).filter(Boolean);
      if (parts.length === 0 || parts.some((s) => !isValidScope(s))) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Invalid scope requested',
        });
      }
    }),
});

function resolveClientIp(c: Context<AppEnv>): string {
  const cfIp = c.req.header('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp;
  const xff = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
  if (xff) return xff;
  return 'unknown';
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function applyIpRateLimit(
  c: Context<AppEnv>,
  prefix: string,
  limit: number,
  windowMs: number,
  errorDescription: string
) {
  const clientIp = resolveClientIp(c);
  const rate = checkRateLimit(rateLimitKey([prefix, clientIp]), limit, windowMs);
  c.header('X-RateLimit-Limit', String(limit));
  c.header('X-RateLimit-Remaining', String(rate.remaining));
  c.header('X-RateLimit-Reset', String(Math.ceil(rate.resetAt / 1000)));
  pruneRateLimitBuckets();

  if (!rate.ok) {
    c.header('Retry-After', String(Math.max(1, Math.ceil((rate.resetAt - Date.now()) / 1000))));
    return c.json(
      {
        error: 'rate_limit_exceeded',
        error_description: errorDescription,
      },
      429
    );
  }
  return null;
}

function isClientActive(client: { unused_expires_at: string | null }): boolean {
  return !client.unused_expires_at || Date.parse(client.unused_expires_at) > Date.now();
}

async function loadActiveClient(supabaseAdmin: TypedSupabaseClient, clientId: string) {
  const { data: client, error } = await supabaseAdmin
    .from('mcp_oauth_clients')
    .select('*')
    .eq('client_id', clientId)
    .maybeSingle();
  if (error || !client || !isClientActive(client)) return null;
  return client;
}

async function parseOAuthBody(c: Context<AppEnv>): Promise<Record<string, unknown> | null> {
  const contentType = (c.req.header('content-type') ?? '').toLowerCase();
  if (contentType.includes('application/x-www-form-urlencoded')) {
    const text = await c.req.text().catch(() => '');
    const params = new URLSearchParams(text);
    const out: Record<string, string> = {};
    for (const [k, v] of params.entries()) {
      out[k] = v;
    }
    return out;
  }
  if (contentType.includes('application/json')) {
    const json = await c.req.json().catch(() => null);
    if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
    return json as Record<string, unknown>;
  }
  const text = await c.req.text().catch(() => '');
  if (!text) return null;
  try {
    const json = JSON.parse(text);
    if (json && typeof json === 'object' && !Array.isArray(json)) {
      return json as Record<string, unknown>;
    }
  } catch {
    const params = new URLSearchParams(text);
    const out: Record<string, string> = {};
    for (const [k, v] of params.entries()) {
      out[k] = v;
    }
    if (Object.keys(out).length > 0) return out;
  }
  return null;
}

function getStringField(body: Record<string, unknown>, key: string): string | undefined {
  const val = body[key];
  return typeof val === 'string' && val.length > 0 ? val : undefined;
}

async function getActiveAdminMembership(
  supabaseAdmin: TypedSupabaseClient,
  workspaceId: string,
  userId: string
): Promise<{ role: Extract<WorkspaceRole, 'owner' | 'admin'> } | null> {
  const { data: membership } = await supabaseAdmin
    .from('workspace_members')
    .select('role')
    .eq('workspace_id', workspaceId)
    .eq('user_id', userId)
    .eq('status', 'active')
    .maybeSingle();
  if (!membership || (membership.role !== 'owner' && membership.role !== 'admin')) {
    return null;
  }
  return { role: membership.role };
}

async function revokeGrantFamily(supabaseAdmin: TypedSupabaseClient, grantId: string) {
  const revokedAt = new Date().toISOString();
  await supabaseAdmin
    .from('mcp_oauth_grants')
    .update({ revoked_at: revokedAt })
    .eq('id', grantId)
    .is('revoked_at', null);
  await supabaseAdmin
    .from('mcp_oauth_tokens')
    .update({ revoked_at: revokedAt })
    .eq('grant_id', grantId)
    .is('revoked_at', null);
}

async function issueOAuthTokens(supabaseAdmin: TypedSupabaseClient, grantId: string) {
  const rawAccessToken = generateOAuthAccessToken();
  const rawRefreshToken = generateOAuthRefreshToken();
  const accessTokenHash = await hashAgentToken(rawAccessToken);
  const refreshTokenHash = await hashAgentToken(rawRefreshToken);
  const nowMs = Date.now();
  const accessExpiresAt = new Date(nowMs + ACCESS_TOKEN_TTL_SEC * 1000).toISOString();
  const refreshExpiresAt = new Date(nowMs + REFRESH_TOKEN_TTL_MS).toISOString();

  const { error } = await supabaseAdmin.from('mcp_oauth_tokens').insert({
    grant_id: grantId,
    access_token_hash: accessTokenHash,
    refresh_token_hash: refreshTokenHash,
    access_expires_at: accessExpiresAt,
    refresh_expires_at: refreshExpiresAt,
  });

  if (error) return null;
  return { rawAccessToken, rawRefreshToken };
}

function protectedResourceMetadata(c: Context<AppEnv>) {
  const baseUrl = resolveApiPublicUrl(c.env, c.req.url);
  return c.json({
    resource: `${baseUrl}/v1/mcp`,
    authorization_servers: [baseUrl],
    scopes_supported: [...AGENT_TOKEN_SCOPES],
    bearer_methods_supported: ['header'],
  });
}

export const wellKnownRoutes = new Hono<AppEnv>();

wellKnownRoutes.get('/oauth-protected-resource', protectedResourceMetadata);
wellKnownRoutes.get('/oauth-protected-resource/v1/mcp', protectedResourceMetadata);

wellKnownRoutes.get('/oauth-authorization-server', (c) => {
  const baseUrl = resolveApiPublicUrl(c.env, c.req.url);
  return c.json({
    issuer: baseUrl,
    authorization_endpoint: `${baseUrl}/oauth/authorize`,
    token_endpoint: `${baseUrl}/oauth/token`,
    registration_endpoint: `${baseUrl}/oauth/register`,
    revocation_endpoint: `${baseUrl}/oauth/revoke`,
    scopes_supported: [...AGENT_TOKEN_SCOPES],
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
  });
});

export const oauthRoutes = new Hono<AppEnv>();

oauthRoutes.post('/register', async (c) => {
  const rateLimited = applyIpRateLimit(
    c,
    'oauth-register',
    DCR_RATE_LIMIT,
    DCR_RATE_WINDOW_MS,
    'Too many client registration requests. Please try again later.'
  );
  if (rateLimited) return rateLimited;

  const rawBody = await c.req.json().catch(() => null);
  const parsed = registerClientSchema.safeParse(rawBody);
  if (!parsed.success) {
    const isRedirectUriError = parsed.error.issues.some((issue) => issue.path[0] === 'redirect_uris');
    return c.json(
      {
        error: isRedirectUriError ? 'invalid_redirect_uri' : 'invalid_client_metadata',
        error_description: parsed.error.issues[0]?.message ?? 'Invalid client registration metadata',
      },
      400
    );
  }

  const clientName = parsed.data.client_name ?? 'MCP Client';
  const redirectUris = [...new Set(parsed.data.redirect_uris)];
  const grantTypes = [...new Set(parsed.data.grant_types)];
  const normalizedScope =
    parsed.data.scope !== undefined
      ? [...new Set(parsed.data.scope.trim().split(/\s+/).filter(Boolean))].join(' ')
      : null;

  const clientId = generateOAuthClientId();
  const clientSecret =
    parsed.data.token_endpoint_auth_method === 'client_secret_post' ? generateOAuthClientSecret() : null;
  const clientSecretHash = clientSecret ? await hashAgentToken(clientSecret) : null;

  const nowMs = Date.now();
  const clientIdIssuedAt = Math.floor(nowMs / 1000);
  const unusedExpiresAt = new Date(nowMs + UNUSED_CLIENT_TTL_MS).toISOString();

  const supabaseAdmin = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);
  const { error: insertError } = await supabaseAdmin.from('mcp_oauth_clients').insert({
    client_id: clientId,
    client_secret_hash: clientSecretHash,
    client_name: clientName,
    redirect_uris: redirectUris,
    token_endpoint_auth_method: parsed.data.token_endpoint_auth_method,
    grant_types: grantTypes,
    response_types: parsed.data.response_types,
    scope: normalizedScope,
    unused_expires_at: unusedExpiresAt,
  });

  if (insertError) {
    return c.json(
      {
        error: 'server_error',
        error_description: 'Failed to register OAuth client.',
      },
      500
    );
  }

  c.header('Cache-Control', 'no-store');
  c.header('Pragma', 'no-cache');

  return c.json(
    {
      client_id: clientId,
      ...(clientSecret ? { client_secret: clientSecret, client_secret_expires_at: 0 } : {}),
      client_id_issued_at: clientIdIssuedAt,
      client_name: clientName,
      redirect_uris: redirectUris,
      token_endpoint_auth_method: parsed.data.token_endpoint_auth_method,
      grant_types: grantTypes,
      response_types: parsed.data.response_types,
      ...(normalizedScope ? { scope: normalizedScope } : {}),
    },
    201
  );
});
oauthRoutes.get('/authorize', async (c) => {
  const responseType = c.req.query('response_type');
  const clientId = c.req.query('client_id')?.trim();
  const redirectUri = c.req.query('redirect_uri');
  const codeChallenge = c.req.query('code_challenge');
  const codeChallengeMethod = c.req.query('code_challenge_method');
  const state = c.req.query('state');
  const rawScope = c.req.query('scope');
  const resource = c.req.query('resource');

  if (!clientId) {
    return c.json({ error: 'invalid_request', error_description: 'client_id is required.' }, 400);
  }

  const supabaseAdmin = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);
  const client = await loadActiveClient(supabaseAdmin, clientId);
  if (!client) {
    return c.json({ error: 'invalid_client', error_description: 'Unknown or expired OAuth client.' }, 400);
  }

  if (!redirectUri || !isValidRedirectUri(redirectUri) || !client.redirect_uris.includes(redirectUri)) {
    return c.json({ error: 'invalid_request', error_description: 'Invalid or unregistered redirect_uri.' }, 400);
  }

  if (responseType !== 'code') {
    return c.json({ error: 'unsupported_response_type', error_description: 'response_type must be code.' }, 400);
  }

  if (!codeChallenge || !/^[A-Za-z0-9_-]{43,128}$/.test(codeChallenge)) {
    return c.json({ error: 'invalid_request', error_description: 'Valid PKCE code_challenge is required.' }, 400);
  }

  if (codeChallengeMethod !== 'S256') {
    return c.json({ error: 'invalid_request', error_description: 'code_challenge_method must be S256.' }, 400);
  }

  if (!state || state.trim().length === 0 || state.length > 512) {
    return c.json({ error: 'invalid_request', error_description: 'state is required.' }, 400);
  }

  let scopes: AgentTokenScope[] = ['read'];
  if (rawScope !== undefined) {
    const parts = rawScope.trim().split(/\s+/).filter(Boolean);
    const normalized = normalizeScopes(parts);
    if (!normalized) {
      return c.json({ error: 'invalid_scope', error_description: 'Invalid scope requested.' }, 400);
    }
    scopes = normalized;
  }

  if (resource !== undefined) {
    const expectedResource = `${resolveApiPublicUrl(c.env, c.req.url)}/v1/mcp`;
    if (resource !== expectedResource) {
      return c.json({ error: 'invalid_target', error_description: 'Invalid resource indicator.' }, 400);
    }
  }

  const now = Date.now();
  const reqToken = await encodeOAuthAuthReq(
    {
      purpose: OAUTH_AUTH_REQ_PURPOSE,
      clientId: client.client_id,
      redirectUri,
      scopes,
      codeChallenge,
      codeChallengeMethod: 'S256',
      state,
      ...(resource !== undefined ? { resource } : {}),
      exp: now + OAUTH_AUTH_REQ_TTL_MS,
      nonce: crypto.randomUUID(),
    },
    c.env.TOKEN_ENCRYPTION_KEY
  );

  const frontendAppUrl = (c.env.FRONTEND_APP_URL || 'https://app.jadwaloka.id').replace(/\/+$/, '');
  const redirectTarget = new URL(`${frontendAppUrl}/oauth/authorize`);
  redirectTarget.searchParams.set('req', reqToken);
  return c.redirect(redirectTarget.toString(), 302);
});

oauthRoutes.post('/token', async (c) => {
  c.header('Cache-Control', 'no-store');
  c.header('Pragma', 'no-cache');

  const rateLimited = applyIpRateLimit(
    c,
    'oauth-token',
    TOKEN_RATE_LIMIT,
    TOKEN_RATE_WINDOW_MS,
    'Too many token requests. Please try again later.'
  );
  if (rateLimited) return rateLimited;

  const body = await parseOAuthBody(c);
  if (!body) {
    return c.json({ error: 'invalid_request', error_description: 'Invalid request body.' }, 400);
  }

  const grantType = getStringField(body, 'grant_type');
  if (grantType !== 'authorization_code' && grantType !== 'refresh_token') {
    return c.json({ error: 'unsupported_grant_type', error_description: 'Unsupported grant_type.' }, 400);
  }

  const clientId = getStringField(body, 'client_id');
  if (!clientId) {
    return c.json({ error: 'invalid_request', error_description: 'client_id is required.' }, 400);
  }

  const supabaseAdmin = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);
  const client = await loadActiveClient(supabaseAdmin, clientId);
  if (!client) {
    return c.json({ error: 'invalid_client', error_description: 'Unknown or expired OAuth client.' }, 401);
  }

  if (client.token_endpoint_auth_method === 'client_secret_post') {
    const clientSecret = getStringField(body, 'client_secret');
    if (!clientSecret || !client.client_secret_hash) {
      return c.json({ error: 'invalid_client', error_description: 'Invalid client credentials.' }, 401);
    }
    const secretHash = await hashAgentToken(clientSecret);
    if (!constantTimeEqual(secretHash, client.client_secret_hash)) {
      return c.json({ error: 'invalid_client', error_description: 'Invalid client credentials.' }, 401);
    }
  }

  if (!client.grant_types.includes(grantType)) {
    return c.json({ error: 'unauthorized_client', error_description: 'Client is not authorized for this grant_type.' }, 400);
  }

  if (grantType === 'authorization_code') {
    const code = getStringField(body, 'code');
    const redirectUri = getStringField(body, 'redirect_uri');
    const codeVerifier = getStringField(body, 'code_verifier');
    const resource = getStringField(body, 'resource');

    if (!code || !redirectUri || !codeVerifier) {
      return c.json({ error: 'invalid_request', error_description: 'code, redirect_uri, and code_verifier are required.' }, 400);
    }

    const codeHash = await hashAgentToken(code);
    const nowIso = new Date().toISOString();
    const { data: consumedCode, error: consumeErr } = await supabaseAdmin
      .from('mcp_oauth_codes')
      .update({ used_at: nowIso })
      .eq('code_hash', codeHash)
      .is('used_at', null)
      .gte('expires_at', nowIso)
      .select('*')
      .maybeSingle();

    if (consumeErr) {
      return c.json({ error: 'server_error', error_description: 'Failed to process authorization code.' }, 500);
    }
    if (!consumedCode) {
      return c.json({ error: 'invalid_grant', error_description: 'Invalid, expired, or already used authorization code.' }, 400);
    }

    if (consumedCode.client_id !== client.client_id || consumedCode.redirect_uri !== redirectUri) {
      return c.json({ error: 'invalid_grant', error_description: 'Client or redirect_uri mismatch.' }, 400);
    }

    const expectedResource = `${resolveApiPublicUrl(c.env, c.req.url)}/v1/mcp`;
    if (resource !== undefined && resource !== (consumedCode.resource ?? expectedResource)) {
      return c.json({ error: 'invalid_target', error_description: 'Resource mismatch.' }, 400);
    }

    const pkceOk = await verifyPkceS256(codeVerifier, consumedCode.code_challenge);
    if (!pkceOk) {
      return c.json({ error: 'invalid_grant', error_description: 'Invalid PKCE code_verifier.' }, 400);
    }

    const membership = await getActiveAdminMembership(supabaseAdmin, consumedCode.workspace_id, consumedCode.user_id);
    if (!membership) {
      return c.json({ error: 'invalid_grant', error_description: 'User is no longer an active workspace owner or admin.' }, 400);
    }

    const { data: grant, error: grantErr } = await supabaseAdmin
      .from('mcp_oauth_grants')
      .insert({
        client_id: client.client_id,
        user_id: consumedCode.user_id,
        workspace_id: consumedCode.workspace_id,
        scopes: consumedCode.scopes,
      })
      .select('*')
      .single();

    if (grantErr || !grant) {
      return c.json({ error: 'server_error', error_description: 'Failed to create OAuth grant.' }, 500);
    }

    const issued = await issueOAuthTokens(supabaseAdmin, grant.id);
    if (!issued) {
      return c.json({ error: 'server_error', error_description: 'Failed to issue OAuth tokens.' }, 500);
    }

    return c.json({
      access_token: issued.rawAccessToken,
      token_type: 'Bearer',
      expires_in: ACCESS_TOKEN_TTL_SEC,
      refresh_token: issued.rawRefreshToken,
      scope: consumedCode.scopes.join(' '),
    });
  }

  // grant_type === 'refresh_token'
  const refreshToken = getStringField(body, 'refresh_token');
  if (!refreshToken) {
    return c.json({ error: 'invalid_request', error_description: 'refresh_token is required.' }, 400);
  }

  const refreshHash = await hashAgentToken(refreshToken);
  const { data: tokenRow, error: tokenLookupErr } = await supabaseAdmin
    .from('mcp_oauth_tokens')
    .select('*, mcp_oauth_grants!inner(*)')
    .eq('refresh_token_hash', refreshHash)
    .maybeSingle();

  if (tokenLookupErr) {
    return c.json({ error: 'server_error', error_description: 'Failed to process refresh token.' }, 500);
  }
  if (!tokenRow) {
    return c.json({ error: 'invalid_grant', error_description: 'Invalid refresh token.' }, 400);
  }

  const grant = tokenRow.mcp_oauth_grants as unknown as {
    id: string;
    client_id: string;
    user_id: string;
    workspace_id: string;
    scopes: string[];
    revoked_at: string | null;
  };

  if (tokenRow.rotated_at !== null || tokenRow.revoked_at !== null) {
    await revokeGrantFamily(supabaseAdmin, grant.id);
    return c.json({ error: 'invalid_grant', error_description: 'Refresh token reuse detected; grant revoked.' }, 400);
  }

  if (
    grant.client_id !== client.client_id ||
    grant.revoked_at !== null ||
    Date.parse(tokenRow.refresh_expires_at) <= Date.now()
  ) {
    return c.json({ error: 'invalid_grant', error_description: 'Refresh token is expired or revoked.' }, 400);
  }

  const membership = await getActiveAdminMembership(supabaseAdmin, grant.workspace_id, grant.user_id);
  if (!membership) {
    return c.json({ error: 'invalid_grant', error_description: 'User is no longer an active workspace owner or admin.' }, 400);
  }

  const rotatedNow = new Date().toISOString();
  const { data: rotatedRow, error: rotateErr } = await supabaseAdmin
    .from('mcp_oauth_tokens')
    .update({ rotated_at: rotatedNow })
    .eq('id', tokenRow.id)
    .is('rotated_at', null)
    .is('revoked_at', null)
    .select('id')
    .maybeSingle();

  if (rotateErr) {
    return c.json({ error: 'server_error', error_description: 'Failed to rotate refresh token.' }, 500);
  }
  if (!rotatedRow) {
    await revokeGrantFamily(supabaseAdmin, grant.id);
    return c.json({ error: 'invalid_grant', error_description: 'Refresh token reuse detected; grant revoked.' }, 400);
  }

  const issued = await issueOAuthTokens(supabaseAdmin, grant.id);
  if (!issued) {
    return c.json({ error: 'server_error', error_description: 'Failed to issue OAuth tokens.' }, 500);
  }

  return c.json({
    access_token: issued.rawAccessToken,
    token_type: 'Bearer',
    expires_in: ACCESS_TOKEN_TTL_SEC,
    refresh_token: issued.rawRefreshToken,
    scope: grant.scopes.join(' '),
  });
});

oauthRoutes.post('/revoke', async (c) => {
  c.header('Cache-Control', 'no-store');
  c.header('Pragma', 'no-cache');

  const body = await parseOAuthBody(c);
  if (!body) {
    return c.json({ error: 'invalid_request', error_description: 'Invalid request body.' }, 400);
  }

  const token = getStringField(body, 'token');
  if (!token) {
    return c.json({ error: 'invalid_request', error_description: 'token is required.' }, 400);
  }

  const clientId = getStringField(body, 'client_id');
  const clientSecret = getStringField(body, 'client_secret');
  const tokenHash = await hashAgentToken(token);
  const supabaseAdmin = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);

  const { data: tokenRow } = await supabaseAdmin
    .from('mcp_oauth_tokens')
    .select('id, grant_id, mcp_oauth_grants!inner(id, client_id)')
    .or(`access_token_hash.eq.${tokenHash},refresh_token_hash.eq.${tokenHash}`)
    .maybeSingle();

  if (tokenRow) {
    const grant = tokenRow.mcp_oauth_grants as unknown as { id: string; client_id: string };
    const client = await loadActiveClient(supabaseAdmin, grant.client_id);

    if (client) {
      if (client.token_endpoint_auth_method === 'client_secret_post') {
        if (!clientId || clientId !== client.client_id || !clientSecret || !client.client_secret_hash) {
          return c.json({ error: 'invalid_client', error_description: 'Invalid client credentials.' }, 401);
        }
        const secretHash = await hashAgentToken(clientSecret);
        if (!constantTimeEqual(secretHash, client.client_secret_hash)) {
          return c.json({ error: 'invalid_client', error_description: 'Invalid client credentials.' }, 401);
        }
      } else if (clientId && clientId !== client.client_id) {
        return c.json({ ok: true }, 200);
      }

      await revokeGrantFamily(supabaseAdmin, grant.id);
    }
  }

  return c.json({ ok: true }, 200);
});

export const oauthApiRoutes = new Hono<AppEnv>();

oauthApiRoutes.use('*', authMiddleware);

oauthApiRoutes.get('/authorize-context', async (c) => {
  const reqToken = c.req.query('req');
  if (!reqToken) {
    return c.json({ error: 'invalid_request', error_description: 'req is required.' }, 400);
  }

  const payload = await decodeOAuthAuthReq(reqToken, c.env.TOKEN_ENCRYPTION_KEY);
  if (!payload) {
    return c.json({ error: 'invalid_request', error_description: 'Invalid or expired authorization request.' }, 400);
  }

  const supabaseAdmin = c.get('supabaseAdmin');
  const client = await loadActiveClient(supabaseAdmin, payload.clientId);
  if (!client || !client.redirect_uris.includes(payload.redirectUri)) {
    return c.json({ error: 'invalid_client', error_description: 'Unknown or expired OAuth client.' }, 400);
  }

  const user = c.get('user');
  const { data: rows, error } = await supabaseAdmin
    .from('workspace_members')
    .select('role, workspace_id, workspaces!inner(id, name, is_personal)')
    .eq('user_id', user.id)
    .eq('status', 'active')
    .in('role', ['owner', 'admin'])
    .order('created_at', { ascending: true });

  if (error) {
    return c.json({ error: 'server_error', error_description: 'Failed to load workspaces.' }, 500);
  }

  const workspaces = (rows ?? [])
    .filter((row: any) => row.role === 'owner' || row.role === 'admin')
    .map((row: any) => ({
      id: row.workspaces.id as string,
      name: row.workspaces.name as string,
      isPersonal: Boolean(row.workspaces.is_personal),
      role: row.role as 'owner' | 'admin',
    }));

  return c.json({
    client_name: client.client_name,
    client_id: client.client_id,
    requestedScopes: payload.scopes,
    redirect_uri: payload.redirectUri,
    workspaces,
  });
});

const consentSchema = z.object({
  req: z.string().min(1),
  decision: z.enum(['approve', 'deny']),
  workspaceId: z.string().uuid().optional(),
  scopes: z.array(z.string()).optional(),
});

oauthApiRoutes.post('/consent', async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const parsed = consentSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      {
        error: 'invalid_request',
        error_description: parsed.error.issues[0]?.message ?? 'Invalid consent payload.',
      },
      400
    );
  }

  const payload = await decodeOAuthAuthReq(parsed.data.req, c.env.TOKEN_ENCRYPTION_KEY);
  if (!payload) {
    return c.json({ error: 'invalid_request', error_description: 'Invalid or expired authorization request.' }, 400);
  }

  const supabaseAdmin = c.get('supabaseAdmin');
  const client = await loadActiveClient(supabaseAdmin, payload.clientId);
  if (!client || !client.redirect_uris.includes(payload.redirectUri)) {
    return c.json({ error: 'invalid_client', error_description: 'Unknown or expired OAuth client.' }, 400);
  }

  const redirectUrl = new URL(payload.redirectUri);

  if (parsed.data.decision === 'deny') {
    redirectUrl.searchParams.set('error', 'access_denied');
    if (payload.state !== undefined) {
      redirectUrl.searchParams.set('state', payload.state);
    }
    return c.json({ redirectTo: redirectUrl.toString() });
  }

  const workspaceId = parsed.data.workspaceId;
  if (!workspaceId) {
    return c.json({ error: 'invalid_request', error_description: 'workspaceId is required.' }, 400);
  }

  const approvedScopes = normalizeScopes(parsed.data.scopes ?? payload.scopes);
  if (!approvedScopes) {
    return c.json({ error: 'invalid_scope', error_description: 'At least one valid scope is required.' }, 400);
  }

  const user = c.get('user');
  const membership = await getActiveAdminMembership(supabaseAdmin, workspaceId, user.id);
  if (!membership) {
    return c.json(
      {
        error: 'forbidden',
        error_description: 'Only active workspace owners or admins can authorize OAuth apps.',
      },
      403
    );
  }

  const rawCode = generateOAuthCode();
  const codeHash = await hashAgentToken(rawCode);
  const expiresAt = new Date(Date.now() + AUTH_CODE_TTL_MS).toISOString();

  const { error: insertErr } = await supabaseAdmin.from('mcp_oauth_codes').insert({
    code_hash: codeHash,
    client_id: client.client_id,
    user_id: user.id,
    workspace_id: workspaceId,
    scopes: approvedScopes,
    redirect_uri: payload.redirectUri,
    code_challenge: payload.codeChallenge,
    resource: payload.resource ?? null,
    expires_at: expiresAt,
  });

  if (insertErr) {
    return c.json({ error: 'server_error', error_description: 'Failed to create authorization code.' }, 500);
  }

  await supabaseAdmin
    .from('mcp_oauth_clients')
    .update({ unused_expires_at: null })
    .eq('client_id', client.client_id);

  c.set('workspace', { id: workspaceId, name: '', role: membership.role });
  await recordWorkspaceAudit(c, {
    action: 'oauth.authorize',
    targetType: 'mcp_oauth_client',
    targetId: client.client_id,
    status: 'success',
    metadata: {
      clientName: client.client_name,
      scopes: approvedScopes,
    },
  });

  redirectUrl.searchParams.set('code', rawCode);
  if (payload.state !== undefined) {
    redirectUrl.searchParams.set('state', payload.state);
  }

  return c.json({ redirectTo: redirectUrl.toString() });
});
