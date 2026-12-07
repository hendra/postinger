import type { Context, MiddlewareHandler } from 'hono';
import { createSupabaseAdmin, createSupabaseUser } from '@postinger/db';
import { MESSAGES_ID } from '@postinger/shared';
import type { AgentTokenScope, AppEnv } from '../types';
import { hashAgentToken, isAgentTokenFormat } from '../lib/agent-tokens';
import { isOAuthAccessTokenFormat, resolveApiPublicUrl } from '../lib/mcp-oauth';
import { resolveWorkspacePlanFields } from '../lib/plans';
import { problemResponse } from '../lib/problem-details';

function unauthorized(c: Context<AppEnv>): Response {
  if (c.req.path.startsWith('/v1/api')) {
    return problemResponse(c, {
      status: 401,
      code: 'UNAUTHORIZED',
      title: 'Unauthorized',
      detail: MESSAGES_ID.UNAUTHORIZED,
    });
  }
  const baseUrl = resolveApiPublicUrl(c.env, c.req.url);
  return c.json(
    { error: MESSAGES_ID.UNAUTHORIZED },
    401,
    {
      'WWW-Authenticate': `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource"`,
    }
  );
}

function forbiddenResponse(c: Context<AppEnv>): Response {
  if (c.req.path.startsWith('/v1/api')) {
    return problemResponse(c, {
      status: 403,
      code: 'FORBIDDEN',
      title: 'Forbidden',
      detail: MESSAGES_ID.FORBIDDEN,
    });
  }
  return c.json({ error: MESSAGES_ID.FORBIDDEN }, 403);
}

export const agentTokenAuthMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const authHeader = c.req.header('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return unauthorized(c);
  }
  const raw = authHeader.slice('Bearer '.length).trim();
  const isOAuth = isOAuthAccessTokenFormat(raw);
  const isOAuthNonAccess = raw.startsWith('pst_oa_') || raw.startsWith('pst_or_') || raw.startsWith('pst_oc_');
  const isStatic = !isOAuth && !isOAuthNonAccess && isAgentTokenFormat(raw);
  if (!raw || (!isOAuth && !isStatic)) {
    return unauthorized(c);
  }

  const supabaseAdmin = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);
  const tokenHash = await hashAgentToken(raw);

  let workspaceId: string;
  let userId: string;
  let agentTokenId: string;
  let scopes: AgentTokenScope[];

  if (isOAuth) {
    const { data: tokenRow, error } = await supabaseAdmin
      .from('mcp_oauth_tokens')
      .select('id, grant_id, access_expires_at, revoked_at, mcp_oauth_grants!inner(id, workspace_id, user_id, scopes, revoked_at)')
      .eq('access_token_hash', tokenHash)
      .maybeSingle();

    if (error || !tokenRow) return unauthorized(c);
    if ((tokenRow as any).revoked_at) return unauthorized(c);

    const expiresAt = (tokenRow as any).access_expires_at
      ? Date.parse((tokenRow as any).access_expires_at)
      : null;
    if (!expiresAt || Number.isNaN(expiresAt) || expiresAt <= Date.now()) {
      return unauthorized(c);
    }

    const grant = (tokenRow as any).mcp_oauth_grants as {
      id: string;
      workspace_id: string;
      user_id: string;
      scopes: string[];
      revoked_at: string | null;
    } | null;
    if (!grant || grant.revoked_at) return unauthorized(c);

    workspaceId = grant.workspace_id;
    userId = grant.user_id;
    agentTokenId = grant.id;
    scopes = (grant.scopes ?? []) as AgentTokenScope[];
  } else {
    const { data: token, error } = await supabaseAdmin
      .from('workspace_agent_tokens')
      .select('id, workspace_id, created_by, scopes, expires_at, revoked_at')
      .eq('token_hash', tokenHash)
      .maybeSingle();

    if (error || !token) return unauthorized(c);
    if ((token as any).revoked_at) return unauthorized(c);
    const expiresAt = (token as any).expires_at ? new Date((token as any).expires_at).getTime() : null;
    if (expiresAt && expiresAt <= Date.now()) return unauthorized(c);

    workspaceId = (token as any).workspace_id as string;
    userId = (token as any).created_by as string;
    agentTokenId = (token as any).id as string;
    scopes = ((token as any).scopes ?? []) as AgentTokenScope[];
  }

  const [{ data: membership }, { data: profile }] = await Promise.all([
    supabaseAdmin
      .from('workspace_members')
      .select('role')
      .eq('workspace_id', workspaceId)
      .eq('user_id', userId)
      .eq('status', 'active')
      .maybeSingle(),
    supabaseAdmin
      .from('profiles')
      .select('email, role')
      .eq('id', userId)
      .maybeSingle(),
  ]);

  if (!membership) return unauthorized(c);
  if (isOAuth && !['owner', 'admin'].includes((membership as any).role)) {
    return unauthorized(c);
  }

  // Update last_used_at asynchronously (best-effort)
  const nowIso = new Date().toISOString();
  const lastUsedPromise = Promise.resolve(
    (
      isOAuth
        ? supabaseAdmin
            .from('mcp_oauth_grants')
            .update({ last_used_at: nowIso })
            .eq('id', agentTokenId)
        : supabaseAdmin
            .from('workspace_agent_tokens')
            .update({ last_used_at: nowIso })
            .eq('id', agentTokenId)
    ).then(() => undefined, () => undefined)
  );

  try {
    c.executionCtx.waitUntil(lastUsedPromise);
  } catch {
    // No ExecutionContext in unit tests / non-Worker environments
  }

  // Get workspace name and plan metadata
  const { data: ws } = await supabaseAdmin
    .from('workspaces')
    .select('id, name, plan, plan_status, trial_started_at, trial_ends_at, plan_expires_at, trial_used_plans')
    .eq('id', workspaceId)
    .maybeSingle();
  if (!ws) return unauthorized(c);
  const planFields = resolveWorkspacePlanFields(ws as any);

  c.set('user', {
    id: userId,
    email: (profile as any)?.email ?? '',
    role: ((profile as any)?.role === 'admin' ? 'admin' : 'user'),
  });
  // No end-user JWT; use admin client for DB ops but scope by workspace_id explicitly in handlers.
  c.set('jwt', '');
  c.set('supabaseAdmin', supabaseAdmin);
  c.set('supabaseUser', createSupabaseUser(c.env.SUPABASE_URL, c.env.SUPABASE_ANON_KEY, '')); // not used for token-auth routes
  c.set('workspace', {
    id: workspaceId,
    name: (ws as any).name,
    role: (membership as any).role,
    ...planFields,
  });
  c.set('agentToken', {
    id: agentTokenId,
    workspaceId,
    scopes,
    authType: isOAuth ? 'oauth' : 'static',
  });

  await next();
  c.header('Cache-Control', 'private, no-store');
};

export function requireAgentScope(scope: AgentTokenScope): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const token = c.get('agentToken');
    if (!token || !token.scopes.includes(scope)) {
      return forbiddenResponse(c);
    }
    await next();
  };
}
