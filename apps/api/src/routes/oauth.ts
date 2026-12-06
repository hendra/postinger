import { Hono, type Context } from 'hono';
import { AGENT_TOKEN_SCOPES, resolveApiPublicUrl } from '../lib/mcp-oauth';
import type { AppEnv } from '../types';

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

oauthRoutes.post('/register', (c) => c.json({ error: 'Not implemented' }, 501));
oauthRoutes.get('/authorize', (c) => c.json({ error: 'Not implemented' }, 501));
oauthRoutes.post('/token', (c) => c.json({ error: 'Not implemented' }, 501));
oauthRoutes.post('/revoke', (c) => c.json({ error: 'Not implemented' }, 501));

export const oauthApiRoutes = new Hono<AppEnv>();

oauthApiRoutes.get('/authorize-context', (c) => c.json({ error: 'Not implemented' }, 501));
oauthApiRoutes.post('/consent', (c) => c.json({ error: 'Not implemented' }, 501));
