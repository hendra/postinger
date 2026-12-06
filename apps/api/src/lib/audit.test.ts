import { describe, expect, it, mock } from 'bun:test';
import type { AgentTokenContext } from '../types';
import { recordWorkspaceAudit } from './audit';

function createAuditContext(agentToken?: AgentTokenContext) {
  const insert = mock().mockResolvedValue({ data: null, error: null });
  const from = mock(() => ({ insert }));
  const values: Record<string, unknown> = {
    supabaseAdmin: { from },
    workspace: { id: 'ws-1', name: 'Workspace', role: 'owner' },
    user: { id: 'user-1', email: 'user@example.com', role: 'user' },
    agentToken,
  };
  const ctx = {
    get: (key: string) => values[key],
  } as Parameters<typeof recordWorkspaceAudit>[0];

  return { ctx, from, insert };
}

describe('recordWorkspaceAudit', () => {
  it('records token_id and null oauth_grant_id when agentToken.authType is static', async () => {
    const { ctx, from, insert } = createAuditContext({
      id: 'tok-1',
      workspaceId: 'ws-1',
      scopes: ['read'],
      authType: 'static',
    });

    await recordWorkspaceAudit(ctx, {
      action: 'mcp.list_posts',
      status: 'success',
    });

    expect(from).toHaveBeenCalledWith('workspace_audit_logs');
    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert.mock.calls[0]?.[0]).toMatchObject({
      workspace_id: 'ws-1',
      actor_user_id: 'user-1',
      token_id: 'tok-1',
      oauth_grant_id: null,
      action: 'mcp.list_posts',
      status: 'success',
    });
  });

  it('records null token_id and oauth_grant_id when agentToken.authType is oauth', async () => {
    const { ctx, from, insert } = createAuditContext({
      id: 'grant-1',
      workspaceId: 'ws-1',
      scopes: ['read', 'draft'],
      authType: 'oauth',
    });

    await recordWorkspaceAudit(ctx, {
      action: 'mcp.create_draft_post',
      targetType: 'post',
      targetId: 'post-1',
      status: 'success',
    });

    expect(from).toHaveBeenCalledWith('workspace_audit_logs');
    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert.mock.calls[0]?.[0]).toMatchObject({
      workspace_id: 'ws-1',
      actor_user_id: 'user-1',
      token_id: null,
      oauth_grant_id: 'grant-1',
      action: 'mcp.create_draft_post',
      target_type: 'post',
      target_id: 'post-1',
      status: 'success',
    });
  });

  it('defaults omitted authType to static and sets both ids to null when agentToken is absent', async () => {
    const omittedAuthType = createAuditContext({
      id: 'tok-2',
      workspaceId: 'ws-1',
      scopes: ['read'],
    });
    await recordWorkspaceAudit(omittedAuthType.ctx, {
      action: 'mcp.list_accounts',
      status: 'success',
    });
    expect(omittedAuthType.insert.mock.calls[0]?.[0]).toMatchObject({
      token_id: 'tok-2',
      oauth_grant_id: null,
    });

    const noToken = createAuditContext(undefined);
    await recordWorkspaceAudit(noToken.ctx, {
      action: 'workspace.update',
      status: 'success',
    });
    expect(noToken.insert.mock.calls[0]?.[0]).toMatchObject({
      token_id: null,
      oauth_grant_id: null,
    });
  });
});
