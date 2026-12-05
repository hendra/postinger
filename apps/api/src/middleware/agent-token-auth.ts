import type { MiddlewareHandler } from 'hono';
import { createSupabaseAdmin, createSupabaseUser } from '@postinger/db';
import { MESSAGES_ID } from '@postinger/shared';
import type { AgentTokenScope, AppEnv } from '../types';
import { hashAgentToken, isAgentTokenFormat } from '../lib/agent-tokens';

export const agentTokenAuthMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const authHeader = c.req.header('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return c.json({ error: MESSAGES_ID.UNAUTHORIZED }, 401);
  }
  const raw = authHeader.slice('Bearer '.length).trim();
  if (!raw || !isAgentTokenFormat(raw)) {
    return c.json({ error: MESSAGES_ID.UNAUTHORIZED }, 401);
  }

  const supabaseAdmin = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);
  const tokenHash = await hashAgentToken(raw);
  const { data: token, error } = await supabaseAdmin
    .from('workspace_agent_tokens')
    .select('id, workspace_id, created_by, scopes, expires_at, revoked_at')
    .eq('token_hash', tokenHash)
    .maybeSingle();

  if (error || !token) return c.json({ error: MESSAGES_ID.UNAUTHORIZED }, 401);
  if ((token as any).revoked_at) return c.json({ error: MESSAGES_ID.UNAUTHORIZED }, 401);
  const expiresAt = (token as any).expires_at ? new Date((token as any).expires_at).getTime() : null;
  if (expiresAt && expiresAt <= Date.now()) return c.json({ error: MESSAGES_ID.UNAUTHORIZED }, 401);

  const workspaceId = (token as any).workspace_id as string;
  const createdBy = (token as any).created_by as string;

  const [{ data: membership }, { data: profile }] = await Promise.all([
    supabaseAdmin
      .from('workspace_members')
      .select('role')
      .eq('workspace_id', workspaceId)
      .eq('user_id', createdBy)
      .eq('status', 'active')
      .maybeSingle(),
    supabaseAdmin
      .from('profiles')
      .select('email, role')
      .eq('id', createdBy)
      .maybeSingle(),
  ]);

  if (!membership) return c.json({ error: MESSAGES_ID.UNAUTHORIZED }, 401);

  // Update last_used_at asynchronously (best-effort)
  void supabaseAdmin
    .from('workspace_agent_tokens')
    .update({ last_used_at: new Date().toISOString() })
    .eq('id', (token as any).id);

  // Get workspace name
  const { data: ws } = await supabaseAdmin.from('workspaces').select('id, name').eq('id', workspaceId).maybeSingle();
  if (!ws) return c.json({ error: MESSAGES_ID.UNAUTHORIZED }, 401);

  c.set('user', {
    id: createdBy,
    email: (profile as any)?.email ?? '',
    role: ((profile as any)?.role === 'admin' ? 'admin' : 'user'),
  });
  // No end-user JWT; use admin client for DB ops but scope by workspace_id explicitly in handlers.
  c.set('jwt', '');
  c.set('supabaseAdmin', supabaseAdmin);
  c.set('supabaseUser', createSupabaseUser(c.env.SUPABASE_URL, c.env.SUPABASE_ANON_KEY, '')); // not used for token-auth routes
  c.set('workspace', { id: workspaceId, name: (ws as any).name, role: (membership as any).role });
  c.set('agentToken', {
    id: (token as any).id as string,
    workspaceId,
    scopes: ((token as any).scopes ?? []) as AgentTokenScope[],
  });

  await next();
  c.header('Cache-Control', 'private, no-store');
};

export function requireAgentScope(scope: AgentTokenScope): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const token = c.get('agentToken');
    if (!token || !token.scopes.includes(scope)) {
      return c.json({ error: MESSAGES_ID.FORBIDDEN }, 403);
    }
    await next();
  };
}
