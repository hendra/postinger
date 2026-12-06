import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { createSupabaseAdmin } from '@postinger/db';
import { hashAgentToken, isValidScope } from '../lib/agent-tokens';
import {
  AGENT_TOKEN_SCOPES,
  generateOAuthClientId,
  generateOAuthClientSecret,
  isValidRedirectUri,
  resolveApiPublicUrl,
} from '../lib/mcp-oauth';
import { checkRateLimit, pruneRateLimitBuckets, rateLimitKey } from '../lib/rate-limit';
import type { AppEnv } from '../types';

const DCR_RATE_LIMIT = 20;
const DCR_RATE_WINDOW_MS = 60_000;
const UNUSED_CLIENT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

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
    token_endpoint_auth_methods_supported: ['none'],
  });
});

export const oauthRoutes = new Hono<AppEnv>();

oauthRoutes.post('/register', async (c) => {
  const clientIp = resolveClientIp(c);
  const rate = checkRateLimit(rateLimitKey(['oauth-register', clientIp]), DCR_RATE_LIMIT, DCR_RATE_WINDOW_MS);
  c.header('X-RateLimit-Limit', String(DCR_RATE_LIMIT));
  c.header('X-RateLimit-Remaining', String(rate.remaining));
  c.header('X-RateLimit-Reset', String(Math.ceil(rate.resetAt / 1000)));
  pruneRateLimitBuckets();

  if (!rate.ok) {
    c.header('Retry-After', String(Math.max(1, Math.ceil((rate.resetAt - Date.now()) / 1000))));
    return c.json(
      {
        error: 'rate_limit_exceeded',
        error_description: 'Too many client registration requests. Please try again later.',
      },
      429
    );
  }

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
oauthRoutes.get('/authorize', (c) => c.json({ error: 'Not implemented' }, 501));
oauthRoutes.post('/token', (c) => c.json({ error: 'Not implemented' }, 501));
oauthRoutes.post('/revoke', (c) => c.json({ error: 'Not implemented' }, 501));

export const oauthApiRoutes = new Hono<AppEnv>();

oauthApiRoutes.get('/authorize-context', (c) => c.json({ error: 'Not implemented' }, 501));
oauthApiRoutes.post('/consent', (c) => c.json({ error: 'Not implemented' }, 501));
