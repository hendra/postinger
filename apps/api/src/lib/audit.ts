import type { AppEnv } from '../types';

type AuditCtx = {
  get: ((k: 'supabaseAdmin') => AppEnv['Variables']['supabaseAdmin'])
    & ((k: 'workspace') => AppEnv['Variables']['workspace'])
    & ((k: 'user') => AppEnv['Variables']['user'])
    & ((k: 'agentToken') => AppEnv['Variables']['agentToken'] | undefined);
};

export async function recordWorkspaceAudit(
  c: AuditCtx,
  input: {
    action: string;
    targetType?: string;
    targetId?: string | null;
    status: 'success' | 'failure';
    errorCategory?: string | null;
    metadata?: Record<string, unknown>;
  }
) {
  try {
    const workspace = c.get('workspace');
    const user = c.get('user');
    const token = c.get('agentToken');
    if (!workspace) return;
    const supabaseAdmin = c.get('supabaseAdmin');
    const authType = token?.authType ?? 'static';
    await supabaseAdmin.from('workspace_audit_logs').insert({
      workspace_id: workspace.id,
      actor_user_id: user?.id ?? null,
      token_id: token && authType === 'static' ? token.id : null,
      oauth_grant_id: token && authType === 'oauth' ? token.id : null,
      action: input.action,
      target_type: input.targetType ?? null,
      target_id: input.targetId ?? null,
      status: input.status,
      error_category: input.errorCategory ?? null,
      metadata: input.metadata ?? {},
    });
  } catch {
    // never break the request on audit failure
  }
}
