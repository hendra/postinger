import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@postinger/db';
import { app } from '../index';
import { TEST_ENV, USER_ID, createBuilder } from '../test/helpers';
import { hashAgentToken } from '../lib/agent-tokens';

const mockGetUser = mock();
const mockFrom = mock();

const WS_ID = 'ws-1';
const TOKEN_ID = 'tok-1';
const RAW_TOKEN = 'pst_abcdefghijklmnopqrstuvwxyzABCDEFGH123456';

async function tokenRow(scopes: string[], extra: Record<string, unknown> = {}) {
  return {
    id: TOKEN_ID,
    workspace_id: WS_ID,
    created_by: USER_ID,
    scopes,
    expires_at: null,
    revoked_at: null,
    ...extra,
  };
}

function mockTokenAuth(scopes: string[], tokenOverrides: Record<string, unknown> = {}) {
  mockFrom.mockImplementation(async (table: string) => { // won't be used; we use sync below
    return createBuilder({ data: null, error: null });
  });
  mockFrom.mockImplementation((table: string) => {
    if (table === 'workspace_agent_tokens') {
      const b: any = createBuilder({ data: null, error: null });
      // select().eq().maybeSingle() for auth; update().eq() for last_used_at
      b.maybeSingle = mock().mockResolvedValue({ data: { id: TOKEN_ID, workspace_id: WS_ID, created_by: USER_ID, scopes, expires_at: null, revoked_at: null, ...tokenOverrides }, error: null });
      b.update = mock(() => b);
      b.eq = mock(() => b);
      b.then = (resolve: any) => Promise.resolve({ data: null, error: null }).then(resolve);
      return b;
    }
    if (table === 'workspace_members') return createBuilder({ data: { role: 'owner' }, error: null });
    if (table === 'profiles') return createBuilder({ data: { email: 'u@test.id', role: 'user' }, error: null });
    if (table === 'workspaces') return createBuilder({ data: { id: WS_ID, name: 'Personal' }, error: null });
    if (table === 'social_accounts') return createBuilder({ data: [{ id: 'acc-1', platform: 'youtube', platform_account_id: 'yt1', account_name: 'Ch', avatar_url: null, status: 'connected', token_expires_at: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' }], error: null });
    if (table === 'posts') return createBuilder({ data: [{ id: 'p1', caption: 'hi', scheduled_at: '2026-12-10T00:00:00Z', status: 'scheduled', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', post_targets: [] }], error: null });
    if (table === 'workspace_audit_logs') return createBuilder({ data: null, error: null });
    return createBuilder({ data: null, error: null });
  });
}

async function mcpCall(body: unknown, token = RAW_TOKEN) {
  return app.request('http://localhost/v1/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  }, TEST_ENV);
}

describe('MCP server', () => {
  beforeEach(() => {
    mockGetUser.mockReset();
    mockFrom.mockReset();
    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation((() => ({ auth: { getUser: mockGetUser }, from: mockFrom })) as any);
    spyOn(dbModule, 'createSupabaseUser').mockImplementation((() => ({ from: mockFrom })) as any);
  });

  afterEach(() => {
    mock.restore();
  });

  it('rejects missing/invalid token', async () => {
    const res = await mcpCall({ jsonrpc: '2.0', id: 1, method: 'initialize' }, 'bad');
    expect(res.status).toBe(401);
  });

  it('rejects unknown token hash', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_agent_tokens') return createBuilder({ data: null, error: null });
      return createBuilder({ data: null, error: null });
    });
    const res = await mcpCall({ jsonrpc: '2.0', id: 1, method: 'initialize' });
    expect(res.status).toBe(401);
  });

  it('initializes and lists tools', async () => {
    mockTokenAuth(['read']);
    const init = await mcpCall({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
    expect(init.status).toBe(200);
    const initBody = await init.json() as any;
    expect(initBody.result.serverInfo.name).toBe('postinger-mcp');

    mockTokenAuth(['read']);
    const listed = await mcpCall({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const listBody = await listed.json() as any;
    const names = listBody.result.tools.map((t: any) => t.name);
    expect(names).toEqual(expect.arrayContaining(['list_social_accounts','list_posts','get_content_calendar','get_post_analytics','generate_caption','create_draft','schedule_post']));
  });

  it('enforces scope for read tool', async () => {
    mockTokenAuth(['read']);
    const res = await mcpCall({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'list_social_accounts', arguments: {} } });
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.result.isError).toBeFalsy();
    expect(body.result.structuredContent.accounts[0].platform).toBe('youtube');
  });

  it('lists persisted analytics through the read-scoped tool', async () => {
    mockTokenAuth(['read']);
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_agent_tokens') return createBuilder({ data: { id: TOKEN_ID, workspace_id: WS_ID, created_by: USER_ID, scopes: ['read'], expires_at: null, revoked_at: null }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner' }, error: null });
      if (table === 'profiles') return createBuilder({ data: { email: 'u@test.id', role: 'user' }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: WS_ID, name: 'Personal' }, error: null });
      if (table === 'post_target_analytics') return createBuilder({ data: [{ post_id: 'p1', platform: 'youtube', views: 120, impressions: null, reach: null, likes: 7, comments: 2, shares: null, saves: null, sync_status: 'ok', fetched_at: '2026-12-01T00:00:00Z' }], error: null });
      return createBuilder({ data: null, error: null });
    });
    const res = await mcpCall({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'get_post_analytics', arguments: { range: '30d' } } });
    const body = await res.json() as any;
    expect(body.result.isError).toBeFalsy();
    expect(body.result.structuredContent.totals.views).toBe(120);
    expect(body.result.structuredContent.topPosts[0].postId).toBe('p1');
  });

  it('rejects insufficient scope', async () => {
    mockTokenAuth(['read']);
    const res = await mcpCall({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'create_draft', arguments: { caption: 'hi', targetAccountIds: [] } } });
    const body = await res.json() as any;
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toContain('insufficient scope');
  });

  it('rejects revoked token', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_agent_tokens') return createBuilder({ data: { id: TOKEN_ID, workspace_id: WS_ID, created_by: USER_ID, scopes: ['read'], expires_at: null, revoked_at: '2026-01-01T00:00:00Z' }, error: null });
      return createBuilder({ data: null, error: null });
    });
    const res = await mcpCall({ jsonrpc: '2.0', id: 1, method: 'initialize' });
    expect(res.status).toBe(401);
  });
});
