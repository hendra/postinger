import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@postinger/db';
import { MESSAGES_ID } from '@postinger/shared';
import * as publisherModule from '../cron/publisher';
import { app } from '../index';
import { ACCOUNT_ID, TEST_ENV, USER_ID, createBuilder } from '../test/helpers';

const mockGetUser = mock();
const mockFrom = mock();

const WS_ID = 'ws-1';
const TOKEN_ID = 'tok-1';
const RAW_TOKEN = 'pst_abcdefghijklmnopqrstuvwxyzABCDEFGH123456';

function mockTokenAuth(scopes: string[], tokenOverrides: Record<string, unknown> = {}) {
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
    if (table === 'post_target_analytics') return createBuilder({ data: [], error: null });
    if (table === 'workspace_audit_logs') return createBuilder({ data: null, error: null });
    return createBuilder({ data: null, error: null });
  });
}

async function mcpCall(body: unknown, opts: { token?: string; origin?: string; headers?: Record<string, string>; method?: string; url?: string; rawBody?: string } = {}) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(opts.headers ?? {}) };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.origin !== undefined) headers.Origin = opts.origin;
  return app.request(opts.url ?? 'http://localhost/v1/mcp', {
    method: opts.method ?? 'POST',
    headers,
    body: opts.rawBody ?? JSON.stringify(body),
  }, TEST_ENV);
}

const INIT = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } };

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
    mockTokenAuth(['read']);
    const res = await mcpCall(INIT, { token: 'bad', origin: 'https://app.postinger.id' });
    expect(res.status).toBe(401);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('rejects unknown token hash', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_agent_tokens') return createBuilder({ data: null, error: null });
      return createBuilder({ data: null, error: null });
    });
    const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id' });
    expect(res.status).toBe(401);
  });

  it('initializes and lists tools (2025-06-18)', async () => {
    mockTokenAuth(['read']);
    const init = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id' });
    expect(init.status).toBe(200);
    const initBody = await init.json() as any;
    expect(initBody.result.protocolVersion).toBe('2025-06-18');
    expect(initBody.result.serverInfo.name).toBe('postinger-mcp');

    mockTokenAuth(['read']);
    const listed = await mcpCall({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { 'MCP-Protocol-Version': '2025-06-18' } });
    const listBody = await listed.json() as any;
    const names = listBody.result.tools.map((t: any) => t.name);
    expect(names).toEqual(expect.arrayContaining([
      'list_social_accounts',
      'list_posts',
      'get_content_calendar',
      'get_post_analytics',
      'generate_caption',
      'create_scheduled_post_placeholder',
      'create_draft',
      'schedule_post',
      'media_import_url',
      'submit_post_for_approval',
      'withdraw_post_approval',
      'approve_post',
      'reject_post',
    ]));
    expect(names).toHaveLength(13);
    const draft = listBody.result.tools.find((t: any) => t.name === 'create_draft');
    const placeholder = listBody.result.tools.find((t: any) => t.name === 'create_scheduled_post_placeholder');
    const listPostsTool = listBody.result.tools.find((t: any) => t.name === 'list_posts');
    expect(draft.description).not.toContain('[DEPRECATED');
    expect(draft.inputSchema.required ?? []).toEqual([]);
    expect(draft.inputSchema.properties.targetAccountIds).toBeDefined();
    expect(draft.inputSchema.properties.scheduledAt).toBeDefined();
    expect(draft.inputSchema.properties.mediaAssetIds).toBeDefined();
    expect(draft.inputSchema.properties.platformOptions).toBeDefined();
    expect(draft.inputSchema.additionalProperties).toBe(false);
    expect(placeholder.inputSchema.required).toEqual(['caption', 'targetAccountIds']);
    expect(placeholder.inputSchema.properties.targetAccountIds.minItems).toBe(1);
    expect(listPostsTool.inputSchema.properties.status.description).toContain('draft');
    expect(listPostsTool.inputSchema.properties.status.description).toContain('pending_approval');
    expect(listPostsTool.inputSchema.properties.limit.type).toBe('integer');
    expect(listBody.result.tools.find((t:any)=>t.name==='get_content_calendar').inputSchema.properties.limit.type).toBe('integer');
  });

  it('enforces scope for read tool', async () => {
    mockTokenAuth(['read']);
    const res = await mcpCall({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'list_social_accounts', arguments: {} } }, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { 'MCP-Protocol-Version': '2025-06-18' } });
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
    const res = await mcpCall({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'get_post_analytics', arguments: { range: '30d' } } }, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { 'MCP-Protocol-Version': '2025-06-18' } });
    const body = await res.json() as any;
    expect(body.result.isError).toBeFalsy();
    expect(body.result.structuredContent.totals.views).toBe(120);
  });

  it('rejects insufficient scope', async () => {
    mockTokenAuth(['read']);
    const res = await mcpCall({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'create_draft', arguments: { caption: 'hi', targetAccountIds: [] } } }, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { 'MCP-Protocol-Version': '2025-06-18' } });
    const body = await res.json() as any;
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toContain('insufficient scope');
  });

  it('rejects revoked token', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_agent_tokens') return createBuilder({ data: { id: TOKEN_ID, workspace_id: WS_ID, created_by: USER_ID, scopes: ['read'], expires_at: null, revoked_at: '2026-01-01T00:00:00Z' }, error: null });
      return createBuilder({ data: null, error: null });
    });
    const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id' });
    expect(res.status).toBe(401);
  });

  describe('Accept negotiation', () => {
    it('rejects explicit q=0 for JSON-only Accept', async () => {
      mockTokenAuth(['read']);
      const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { Accept: 'application/json;q=0' } });
      expect(res.status).toBe(406);
    });

    it('rejects explicit q=0 for SSE-only Accept', async () => {
      mockTokenAuth(['read']);
      const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { Accept: 'text/event-stream;q=0' } });
      expect(res.status).toBe(406);
    });

    it('rejects when all supported media types are q=0 (including wildcard)', async () => {
      mockTokenAuth(['read']);
      const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { Accept: 'application/json;q=0, text/event-stream;q=0, */*;q=0' } });
      expect(res.status).toBe(406);
    });

    it('respects specificity: exact q=0 overrides */* q=1 for JSON', async () => {
      mockTokenAuth(['read']);
      const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { Accept: '*/*;q=1, application/json;q=0' } });
      // JSON explicitly unacceptable; SSE still acceptable via */*.
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type') ?? '').toContain('text/event-stream');
    });

    it('respects specificity: exact q=0 overrides */* q=1 for SSE', async () => {
      mockTokenAuth(['read']);
      const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { Accept: '*/*;q=1, text/event-stream;q=0' } });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type') ?? '').toContain('application/json');
    });

    it('selects SSE when it has strictly higher q than JSON', async () => {
      mockTokenAuth(['read']);
      const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { Accept: 'application/json;q=0.2, text/event-stream;q=1' } });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type') ?? '').toContain('text/event-stream');
    });

    it('selects JSON when JSON q is higher (combined weighted)', async () => {
      mockTokenAuth(['read']);
      const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { Accept: 'application/json;q=1, text/event-stream;q=0.5' } });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type') ?? '').toContain('application/json');
    });

    it('handles multiple media types and picks supported JSON', async () => {
      mockTokenAuth(['read']);
      const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { Accept: 'text/plain, text/html;q=0.9, application/json;q=0.8' } });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type') ?? '').toContain('application/json');
    });

    it('treats malformed q as unacceptable for that range (defined behavior) and falls back safely', async () => {
      mockTokenAuth(['read']);
      // malformed q on json means json range is unusable (q treated as 0); no other supported range => 406
      const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { Accept: 'application/json;q=banana' } });
      expect(res.status).toBe(406);
    });

    it('treats out-of-range q as malformed (unacceptable for that range)', async () => {
      mockTokenAuth(['read']);
      const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { Accept: 'application/json;q=1.5, text/event-stream;q=2' } });
      expect(res.status).toBe(406);
    });

    it('keeps default JSON behavior when Accept is omitted', async () => {
      mockTokenAuth(['read']);
      const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id' });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type') ?? '').toContain('application/json');
    });

    it('selects max q for duplicate exact ranges (application/json q=1,q=0)', async () => {
      mockTokenAuth(['read']);
      const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { Accept: 'application/json;q=1, application/json;q=0' } });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type') ?? '').toContain('application/json');
    });

    it('selects max q for duplicate exact ranges (application/json q=0,q=1)', async () => {
      mockTokenAuth(['read']);
      const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { Accept: 'application/json;q=0, application/json;q=1' } });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type') ?? '').toContain('application/json');
    });

    it('selects max q for duplicate type-wildcard ranges (application/* q=1,q=0)', async () => {
      mockTokenAuth(['read']);
      const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { Accept: 'application/*;q=1, application/*;q=0' } });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type') ?? '').toContain('application/json');
    });

    it('selects max q for duplicate type-wildcard ranges (application/* q=0,q=1)', async () => {
      mockTokenAuth(['read']);
      const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { Accept: 'application/*;q=0, application/*;q=1' } });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type') ?? '').toContain('application/json');
    });

    it('selects max q for duplicate global-wildcard ranges (*/* q=1,q=0)', async () => {
      mockTokenAuth(['read']);
      const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { Accept: '*/*;q=1, */*;q=0' } });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type') ?? '').toContain('application/json');
    });

    it('selects max q for duplicate global-wildcard ranges (*/* q=0,q=1)', async () => {
      mockTokenAuth(['read']);
      const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { Accept: '*/*;q=0, */*;q=1' } });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type') ?? '').toContain('application/json');
    });

    it('specificity wins: exact application/json q=0 overrides application/* q=1', async () => {
      mockTokenAuth(['read']);
      // Exact json is q=0 (more specific) so JSON unacceptable; application/* does not match text/event-stream.
      const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { Accept: 'application/json;q=0, application/*;q=1' } });
      expect(res.status).toBe(406);
    });

    it('specificity wins: application/* q=0 overrides */* q=1 for JSON but not SSE', async () => {
      mockTokenAuth(['read']);
      // application/* (more specific) makes JSON q=0; */* still allows text/event-stream.
      const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { Accept: 'application/*;q=0, */*;q=1' } });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type') ?? '').toContain('text/event-stream');
    });

    it('application/* negotiates JSON when only JSON is acceptable', async () => {
      mockTokenAuth(['read']);
      const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { Accept: 'application/*;q=1, text/event-stream;q=0' } });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type') ?? '').toContain('application/json');
    });

    it('application/* alone selects JSON (SSE not matched by application/*)', async () => {
      mockTokenAuth(['read']);
      const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { Accept: 'application/*;q=1' } });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type') ?? '').toContain('application/json');
    });

    it('application/* weighted: SSE wins when text/event-stream has higher q', async () => {
      mockTokenAuth(['read']);
      const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { Accept: 'application/*;q=0.2, text/event-stream;q=1' } });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type') ?? '').toContain('text/event-stream');
    });

    it('application/* weighted: JSON wins when application/* has higher q than SSE', async () => {
      mockTokenAuth(['read']);
      const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { Accept: 'application/*;q=1, text/event-stream;q=0.5' } });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type') ?? '').toContain('application/json');
    });

    it('selects max q for duplicate exact ranges with valid nonzero qualities (0.2,0.8)', async () => {
      mockTokenAuth(['read']);
      const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { Accept: 'application/json;q=0.2, application/json;q=0.8' } });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type') ?? '').toContain('application/json');
    });

    it('selects max q for duplicate exact ranges with valid nonzero qualities (0.8,0.2)', async () => {
      mockTokenAuth(['read']);
      const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { Accept: 'application/json;q=0.8, application/json;q=0.2' } });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type') ?? '').toContain('application/json');
    });

    it('selects max q for duplicate wildcard ranges with valid nonzero qualities (0.3,0.7)', async () => {
      mockTokenAuth(['read']);
      const res = await mcpCall(INIT, { token: RAW_TOKEN, origin: 'https://app.postinger.id', headers: { Accept: '*/*;q=0.3, */*;q=0.7' } });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type') ?? '').toContain('application/json');
    });
  });

  describe('OAuth 2.1 access token auth & WWW-Authenticate', () => {
    const OAUTH_TOKEN = 'pst_oa_abcdefghijklmnopqrstuvwxyzABCDEFGH123456';
    const GRANT_ID = 'grant-oauth-1';

    function mockOAuthTokenAuth(opts: {
      scopes?: string[];
      tokenOverrides?: Record<string, unknown>;
      grantOverrides?: Record<string, unknown>;
      memberRole?: string | null;
      auditRows?: Array<Record<string, unknown>>;
    } = {}) {
      const scopes = opts.scopes ?? ['read'];
      const grantData = {
        id: GRANT_ID,
        workspace_id: WS_ID,
        user_id: USER_ID,
        scopes,
        revoked_at: null,
        ...opts.grantOverrides,
      };
      const tokenData = {
        id: 'oatok-1',
        grant_id: GRANT_ID,
        access_expires_at: new Date(Date.now() + 3600_000).toISOString(),
        rotated_at: null,
        revoked_at: null,
        mcp_oauth_grants: grantData,
        ...opts.tokenOverrides,
      };

      mockFrom.mockImplementation((table: string) => {
        if (table === 'mcp_oauth_tokens') {
          return createBuilder({ data: tokenData, error: null });
        }
        if (table === 'mcp_oauth_grants') {
          const b: any = createBuilder({ data: null, error: null });
          b.update = mock(() => b);
          b.eq = mock(() => b);
          b.then = (resolve: any) => Promise.resolve({ data: null, error: null }).then(resolve);
          return b;
        }
        if (table === 'workspace_members') {
          return createBuilder({
            data: opts.memberRole === null ? null : { role: opts.memberRole ?? 'owner' },
            error: null,
          });
        }
        if (table === 'profiles') return createBuilder({ data: { email: 'u@test.id', role: 'user' }, error: null });
        if (table === 'workspaces') return createBuilder({ data: { id: WS_ID, name: 'Personal' }, error: null });
        if (table === 'social_accounts') {
          return createBuilder({
            data: [{
              id: 'acc-1',
              platform: 'youtube',
              platform_account_id: 'yt1',
              account_name: 'Ch',
              avatar_url: null,
              status: 'connected',
              token_expires_at: null,
              created_at: '2026-01-01T00:00:00Z',
              updated_at: '2026-01-01T00:00:00Z',
            }],
            error: null,
          });
        }
        if (table === 'workspace_audit_logs') {
          const b: any = createBuilder({ data: null, error: null });
          b.insert = mock((row: Record<string, unknown>) => {
            opts.auditRows?.push(row);
            return b;
          });
          return b;
        }
        return createBuilder({ data: null, error: null });
      });
    }

    it('returns 401 with WWW-Authenticate resource_metadata header when unauthenticated', async () => {
      const res = await mcpCall(INIT, { origin: 'https://app.postinger.id' });
      expect(res.status).toBe(401);
      expect(res.headers.get('WWW-Authenticate')).toBe(
        'Bearer resource_metadata="http://localhost/.well-known/oauth-protected-resource"'
      );
    });

    it('authenticates valid pst_oa_... token and records oauth_grant_id with null token_id in audit log', async () => {
      const auditRows: Array<Record<string, unknown>> = [];
      mockOAuthTokenAuth({ scopes: ['read'], auditRows });

      const readRes = await mcpCall(
        { jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'list_social_accounts', arguments: {} } },
        { token: OAUTH_TOKEN, origin: 'https://app.postinger.id', headers: { 'MCP-Protocol-Version': '2025-06-18' } }
      );
      expect(readRes.status).toBe(200);
      const readBody = await readRes.json() as any;
      expect(readBody.result.isError).toBeFalsy();

      // Trigger an audited MCP tool call (forbidden_scope logs via recordWorkspaceAudit)
      const auditRes = await mcpCall(
        { jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'create_draft', arguments: { caption: 'hi', targetAccountIds: [] } } },
        { token: OAUTH_TOKEN, origin: 'https://app.postinger.id', headers: { 'MCP-Protocol-Version': '2025-06-18' } }
      );
      expect(auditRes.status).toBe(200);
      expect(auditRows.length).toBe(1);
      expect(auditRows[0]?.token_id).toBeNull();
      expect(auditRows[0]?.oauth_grant_id).toBe(GRANT_ID);
    });

    it('rejects OAuth token when grant is revoked', async () => {
      mockOAuthTokenAuth({ grantOverrides: { revoked_at: '2026-01-01T00:00:00Z' } });
      const res = await mcpCall(INIT, { token: OAUTH_TOKEN, origin: 'https://app.postinger.id' });
      expect(res.status).toBe(401);
      expect(res.headers.get('WWW-Authenticate')).toBe(
        'Bearer resource_metadata="http://localhost/.well-known/oauth-protected-resource"'
      );
    });

    it('rejects OAuth token when access token is expired', async () => {
      mockOAuthTokenAuth({ tokenOverrides: { access_expires_at: new Date(Date.now() - 60_000).toISOString() } });
      const res = await mcpCall(INIT, { token: OAUTH_TOKEN, origin: 'https://app.postinger.id' });
      expect(res.status).toBe(401);
      expect(res.headers.get('WWW-Authenticate')).toBe(
        'Bearer resource_metadata="http://localhost/.well-known/oauth-protected-resource"'
      );
    });

    it('rejects OAuth token when workspace member role was demoted to member or is inactive', async () => {
      mockOAuthTokenAuth({ memberRole: 'member' });
      const demoted = await mcpCall(INIT, { token: OAUTH_TOKEN, origin: 'https://app.postinger.id' });
      expect(demoted.status).toBe(401);
      expect(demoted.headers.get('WWW-Authenticate')).toBe(
        'Bearer resource_metadata="http://localhost/.well-known/oauth-protected-resource"'
      );

      mockOAuthTokenAuth({ memberRole: null });
      const inactive = await mcpCall(INIT, { token: OAUTH_TOKEN, origin: 'https://app.postinger.id' });
      expect(inactive.status).toBe(401);
    });

    it('exposes WWW-Authenticate and Mcp-Session-Id in /v1/mcp CORS headers', async () => {
      const res = await mcpCall(INIT, { origin: 'https://app.postinger.id' });
      expect(res.status).toBe(401);
      const expose = res.headers.get('Access-Control-Expose-Headers') ?? '';
      expect(expose).toContain('Mcp-Session-Id');
      expect(expose).toContain('WWW-Authenticate');
    });

    it('rejects pst_or_ and pst_oc_ tokens immediately without querying workspace_agent_tokens', async () => {
      mockTokenAuth(['read']);
      for (const badToken of [
        'pst_or_abcdefghijklmnopqrstuvwxyzABCDEFGH123456',
        'pst_oc_abcdefghijklmnopqrstuvwxyzABCDEFGH123456',
        'pst_oa_short',
      ]) {
        const res = await mcpCall(INIT, { token: badToken, origin: 'https://app.postinger.id' });
        expect(res.status).toBe(401);
      }
      expect(mockFrom).not.toHaveBeenCalled();
    });

    it('invokes .then on last_used_at update builder for both OAuth and static token requests', async () => {
      let oauthThenCalled = false;
      let oauthLastUsedPayload: Record<string, unknown> | null = null;
      mockFrom.mockImplementation((table: string) => {
        if (table === 'mcp_oauth_tokens') {
          return createBuilder({
            data: {
              id: 'oatok-1',
              grant_id: GRANT_ID,
              access_expires_at: new Date(Date.now() + 3600_000).toISOString(),
              rotated_at: null,
              revoked_at: null,
              mcp_oauth_grants: {
                id: GRANT_ID,
                workspace_id: WS_ID,
                user_id: USER_ID,
                scopes: ['read'],
                revoked_at: null,
              },
            },
            error: null,
          });
        }
        if (table === 'mcp_oauth_grants') {
          const b: any = createBuilder({ data: null, error: null });
          b.update = mock((payload: Record<string, unknown>) => {
            oauthLastUsedPayload = payload;
            return b;
          });
          b.eq = mock(() => b);
          b.then = mock((resolve: any, reject?: any) => {
            oauthThenCalled = true;
            return Promise.resolve({ data: null, error: null }).then(resolve, reject);
          });
          return b;
        }
        if (table === 'workspace_members') return createBuilder({ data: { role: 'owner' }, error: null });
        if (table === 'profiles') return createBuilder({ data: { email: 'u@test.id', role: 'user' }, error: null });
        if (table === 'workspaces') return createBuilder({ data: { id: WS_ID, name: 'Personal' }, error: null });
        return createBuilder({ data: null, error: null });
      });

      const oauthWaitUntilPromises: Promise<unknown>[] = [];
      const oauthRes = await app.fetch(
        new Request('http://localhost/v1/mcp', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://app.postinger.id',
            Authorization: `Bearer ${OAUTH_TOKEN}`,
          },
          body: JSON.stringify(INIT),
        }),
        TEST_ENV,
        { waitUntil: (p: Promise<unknown>) => oauthWaitUntilPromises.push(p), passThroughOnException: () => {} } as any
      );
      expect(oauthRes.status).toBe(200);
      expect(oauthLastUsedPayload).toBeTruthy();
      expect(typeof (oauthLastUsedPayload as any).last_used_at).toBe('string');
      expect(oauthThenCalled).toBe(true);
      expect(oauthWaitUntilPromises.length).toBe(1);
      await Promise.all(oauthWaitUntilPromises);

      let staticThenCalled = false;
      let staticLastUsedPayload: Record<string, unknown> | null = null;
      mockFrom.mockImplementation((table: string) => {
        if (table === 'workspace_agent_tokens') {
          const b: any = createBuilder({ data: null, error: null });
          b.maybeSingle = mock().mockResolvedValue({
            data: { id: TOKEN_ID, workspace_id: WS_ID, created_by: USER_ID, scopes: ['read'], expires_at: null, revoked_at: null },
            error: null,
          });
          b.update = mock((payload: Record<string, unknown>) => {
            staticLastUsedPayload = payload;
            return b;
          });
          b.eq = mock(() => b);
          b.then = mock((resolve: any, reject?: any) => {
            staticThenCalled = true;
            return Promise.resolve({ data: null, error: null }).then(resolve, reject);
          });
          return b;
        }
        if (table === 'workspace_members') return createBuilder({ data: { role: 'owner' }, error: null });
        if (table === 'profiles') return createBuilder({ data: { email: 'u@test.id', role: 'user' }, error: null });
        if (table === 'workspaces') return createBuilder({ data: { id: WS_ID, name: 'Personal' }, error: null });
        return createBuilder({ data: null, error: null });
      });

      const staticWaitUntilPromises: Promise<unknown>[] = [];
      const staticRes = await app.fetch(
        new Request('http://localhost/v1/mcp', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://app.postinger.id',
            Authorization: `Bearer ${RAW_TOKEN}`,
          },
          body: JSON.stringify(INIT),
        }),
        TEST_ENV,
        { waitUntil: (p: Promise<unknown>) => staticWaitUntilPromises.push(p), passThroughOnException: () => {} } as any
      );
      expect(staticRes.status).toBe(200);
      expect(staticLastUsedPayload).toBeTruthy();
      expect(typeof (staticLastUsedPayload as any).last_used_at).toBe('string');
      expect(staticThenCalled).toBe(true);
      expect(staticWaitUntilPromises.length).toBe(1);
      await Promise.all(staticWaitUntilPromises);
    });
  });

  describe('Draft and approval MCP tools', () => {
    const POST_ID = '33333333-3333-4333-8333-333333333333';
    const OTHER_USER_ID = '44444444-4444-4444-8444-444444444444';
    const FUTURE_ISO = new Date(Date.now() + 7200_000).toISOString();

    function fakeExecutionCtx() {
      const waitUntil = mock<(promise: Promise<unknown>) => void>();
      return {
        ctx: { waitUntil, passThroughOnException: mock() } as unknown as ExecutionContext,
        waitUntil,
      };
    }

    function setupMcpRoleMocks(
      opts: { scopes: string[]; role?: 'owner' | 'admin' | 'member'; userId?: string },
      onTable?: (table: string, callIdx: number) => any
    ) {
      const counts: Record<string, number> = {};
      mockFrom.mockImplementation((table: string) => {
        counts[table] = (counts[table] ?? 0) + 1;
        const custom = onTable?.(table, counts[table]);
        if (custom) return custom;
        if (table === 'workspace_agent_tokens') {
          const b: any = createBuilder({ data: null, error: null });
          b.maybeSingle = mock().mockResolvedValue({
            data: {
              id: TOKEN_ID,
              workspace_id: WS_ID,
              created_by: opts.userId ?? USER_ID,
              scopes: opts.scopes,
              expires_at: null,
              revoked_at: null,
            },
            error: null,
          });
          b.update = mock(() => b);
          b.eq = mock(() => b);
          b.then = (resolve: any) => Promise.resolve({ data: null, error: null }).then(resolve);
          return b;
        }
        if (table === 'workspace_members') return createBuilder({ data: { role: opts.role ?? 'owner' }, error: null });
        if (table === 'profiles') return createBuilder({ data: { email: 'u@test.id', role: 'user' }, error: null });
        if (table === 'workspaces') return createBuilder({ data: { id: WS_ID, name: 'Personal' }, error: null });
        if (table === 'workspace_audit_logs') return createBuilder({ data: null, error: null });
        return createBuilder({ data: null, error: null });
      });
    }

    async function callTool(name: string, args: Record<string, unknown>, executionCtx?: ExecutionContext) {
      const req = new Request('http://localhost/v1/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://app.postinger.id',
          Authorization: `Bearer ${RAW_TOKEN}`,
          'MCP-Protocol-Version': '2025-06-18',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 99,
          method: 'tools/call',
          params: { name, arguments: args },
        }),
      });
      return app.fetch(req, TEST_ENV, executionCtx);
    }

    it('list_posts accepts draft and pending_approval statuses', async () => {
      setupMcpRoleMocks({ scopes: ['read'], role: 'member' }, (table) => {
        if (table === 'posts') {
          return createBuilder({
            data: [
              { id: POST_ID, caption: 'Draft idea', scheduled_at: null, status: 'draft', post_targets: [] },
            ],
            error: null,
          });
        }
        return null;
      });
      const res = await callTool('list_posts', { status: 'draft,pending_approval' });
      expect(res.status).toBe(200);
      const body = (await res.json()) as any;
      expect(body.result.isError).toBeFalsy();
      expect(body.result.structuredContent.items).toHaveLength(1);
      expect(body.result.structuredContent.items[0].status).toBe('draft');
    });

    it('create_draft creates a real draft post without targetAccountIds or scheduledAt (even for member)', async () => {
      let insertedPost: Record<string, unknown> | null = null;
      setupMcpRoleMocks({ scopes: ['draft'], role: 'member' }, (table) => {
        if (table === 'posts') {
          const b: any = createBuilder({
            data: {
              id: POST_ID,
              user_id: USER_ID,
              caption: 'Rough idea',
              media_asset_ids: [],
              scheduled_at: null,
              status: 'draft',
              platform_options: {},
              created_at: '2026-12-07T00:00:00Z',
              updated_at: '2026-12-07T00:00:00Z',
            },
            error: null,
          });
          b.insert = mock((payload: Record<string, unknown>) => {
            insertedPost = payload;
            return b;
          });
          return b;
        }
        return null;
      });

      const res = await callTool('create_draft', { caption: 'Rough idea' });
      expect(res.status).toBe(200);
      const body = (await res.json()) as any;
      expect(body.result.isError).toBeFalsy();
      expect(body.result.structuredContent.post.status).toBe('draft');
      expect(body.result.structuredContent.post.scheduled_at).toBeNull();
      expect(body.result.structuredContent.targets).toEqual([]);
      expect(body.result.structuredContent.deprecated).toBeUndefined();
      expect(insertedPost).toMatchObject({
        caption: 'Rough idea',
        status: 'draft',
        scheduled_at: null,
      });
    });

    it('create_draft rejects completely empty draft with isError', async () => {
      setupMcpRoleMocks({ scopes: ['draft'], role: 'member' });
      const res = await callTool('create_draft', { caption: '   ' });
      expect(res.status).toBe(200);
      const body = (await res.json()) as any;
      expect(body.result.isError).toBe(true);
    });

    it('create_scheduled_post_placeholder rejects member role with JSON-RPC error', async () => {
      setupMcpRoleMocks({ scopes: ['draft'], role: 'member' });
      const res = await callTool('create_scheduled_post_placeholder', {
        caption: 'Placeholder',
        targetAccountIds: [ACCOUNT_ID],
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as any;
      expect(body.result.isError).toBe(true);
      expect(body.result.content[0].text).toBe(MESSAGES_ID.APPROVAL_REQUIRED);
    });

    it('create_scheduled_post_placeholder still works for owner', async () => {
      setupMcpRoleMocks({ scopes: ['draft'], role: 'owner' }, (table) => {
        if (table === 'social_accounts') {
          return createBuilder({
            data: [{ id: ACCOUNT_ID, platform: 'facebook', status: 'connected', encrypted_access_token: 'enc' }],
            error: null,
          });
        }
        if (table === 'posts') {
          return createBuilder({
            data: { id: POST_ID, caption: 'Placeholder', status: 'scheduled', scheduled_at: FUTURE_ISO },
            error: null,
          });
        }
        if (table === 'post_targets') {
          return createBuilder({
            data: [{ id: 'tgt-1', post_id: POST_ID, social_account_id: ACCOUNT_ID, platform: 'facebook', status: 'pending' }],
            error: null,
          });
        }
        return null;
      });
      const res = await callTool('create_scheduled_post_placeholder', {
        caption: 'Placeholder',
        targetAccountIds: [ACCOUNT_ID],
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as any;
      expect(body.result.isError).toBeFalsy();
      expect(body.result.structuredContent.post.status).toBe('scheduled');
    });

    it('schedule_post rejects member role with JSON-RPC error even when token has schedule scope', async () => {
      setupMcpRoleMocks({ scopes: ['schedule'], role: 'member' });
      const res = await callTool('schedule_post', {
        postId: POST_ID,
        scheduledAt: FUTURE_ISO,
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as any;
      expect(body.result.isError).toBe(true);
      expect(body.result.content[0].text).toBe(MESSAGES_ID.APPROVAL_REQUIRED);
    });

    it('schedule_post rejects a disabled platform before dispatch', async () => {
      const tigrisModule = await import('../lib/tigris');
      spyOn(tigrisModule, 'headTigrisObject').mockResolvedValue({ exists: true, contentLength: 100, contentType: 'image/jpeg' } as any);
      setupMcpRoleMocks({ scopes: ['schedule'], role: 'owner' }, (table) => {
        if (table === 'posts') return createBuilder({ data: { id: POST_ID, user_id: USER_ID, status: 'draft', caption: 'Ready', media_asset_ids: ['33333333-3333-4333-8333-333333333333'], platform_options: { pinterest: { boardId: 'b1', link: 'https://postinger.id' } } }, error: null });
        if (table === 'post_targets') return createBuilder({ data: [{ id: 'tgt-disabled', social_account_id: ACCOUNT_ID, platform: 'pinterest', platform_options: { boardId: 'b1', link: 'https://postinger.id' } }], error: null });
        if (table === 'social_accounts') return createBuilder({ data: [{ id: ACCOUNT_ID, platform: 'pinterest', status: 'connected' }], error: null });
        if (table === 'media_assets') return createBuilder({ data: [{ id: '33333333-3333-4333-8333-333333333333', user_id: USER_ID, status: 'pending', content_type: 'image/jpeg', size_bytes: 100, object_key: 'uploads/u/p.jpg' }], error: null });
        return null;
      });
      const res = await callTool('schedule_post', { postId: POST_ID, scheduledAt: FUTURE_ISO });
      expect(res.status).toBe(200);
      const body = (await res.json()) as any;
      expect(body.result.isError).toBe(true);
      expect(body.result.content[0].text).toContain(MESSAGES_ID.PLATFORM_UNAVAILABLE);
    });

    it('schedule_post promotes an existing valid draft to scheduled for owner', async () => {
      setupMcpRoleMocks({ scopes: ['schedule'], role: 'owner' }, (table, callIdx) => {
        if (table === 'posts') {
          if (callIdx === 1) {
            return createBuilder({
              data: {
                id: POST_ID,
                user_id: USER_ID,
                status: 'draft',
                caption: 'Ready for threads',
                media_asset_ids: [],
                platform_options: {},
              },
              error: null,
            });
          }
          return createBuilder({
            data: {
              id: POST_ID,
              caption: 'Ready for threads',
              scheduled_at: FUTURE_ISO,
              status: 'scheduled',
              updated_at: '2026-12-07T00:00:00Z',
            },
            error: null,
          });
        }
        if (table === 'post_targets') {
          return createBuilder({
            data: [{ id: 'tgt-1', social_account_id: ACCOUNT_ID, platform: 'facebook', platform_options: {} }],
            error: null,
          });
        }
        if (table === 'social_accounts') {
          return createBuilder({
            data: [{ id: ACCOUNT_ID, platform: 'facebook', status: 'connected', encrypted_access_token: 'enc' }],
            error: null,
          });
        }
        return null;
      });

      const res = await callTool('schedule_post', {
        postId: POST_ID,
        scheduledAt: FUTURE_ISO,
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as any;
      expect(body.result.isError).toBeFalsy();
      expect(body.result.structuredContent.post.status).toBe('scheduled');
      expect(body.result.structuredContent.post.scheduled_at).toBe(FUTURE_ISO);
    });

    it('schedule_post rejects promoting a draft without targets', async () => {
      setupMcpRoleMocks({ scopes: ['schedule'], role: 'owner' }, (table) => {
        if (table === 'posts') {
          return createBuilder({
            data: {
              id: POST_ID,
              user_id: USER_ID,
              status: 'draft',
              caption: 'No targets yet',
              media_asset_ids: [],
              platform_options: {},
            },
            error: null,
          });
        }
        if (table === 'post_targets') {
          return createBuilder({ data: [], error: null });
        }
        return null;
      });

      const res = await callTool('schedule_post', {
        postId: POST_ID,
        scheduledAt: FUTURE_ISO,
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as any;
      expect(body.result.isError).toBe(true);
      expect(body.result.content[0].text).toBe(MESSAGES_ID.TARGET_ACCOUNTS_REQUIRED);
    });

    it('submit_post_for_approval requires draft scope and lets member submit own draft', async () => {
      setupMcpRoleMocks({ scopes: ['read'], role: 'member' });
      const noScope = await callTool('submit_post_for_approval', { postId: POST_ID });
      const noScopeBody = (await noScope.json()) as any;
      expect(noScopeBody.result.isError).toBe(true);
      expect(noScopeBody.result.content[0].text).toContain('insufficient scope');

      setupMcpRoleMocks({ scopes: ['draft'], role: 'member' }, (table, callIdx) => {
        if (table === 'posts') {
          if (callIdx === 1) {
            return createBuilder({
              data: {
                id: POST_ID,
                user_id: USER_ID,
                status: 'draft',
                caption: 'Submit me',
                scheduled_at: null,
                media_asset_ids: [],
                platform_options: {},
              },
              error: null,
            });
          }
          return createBuilder({
            data: { id: POST_ID, status: 'pending_approval', submitted_by: USER_ID },
            error: null,
          });
        }
        if (table === 'post_targets') {
          return createBuilder({
            data: [{ id: 'tgt-1', social_account_id: ACCOUNT_ID, platform: 'facebook', platform_options: {} }],
            error: null,
          });
        }
        if (table === 'social_accounts') {
          return createBuilder({
            data: [{ id: ACCOUNT_ID, platform: 'facebook', status: 'connected', encrypted_access_token: 'enc' }],
            error: null,
          });
        }
        return null;
      });

      const okRes = await callTool('submit_post_for_approval', { postId: POST_ID, scheduledAt: FUTURE_ISO });
      const okBody = (await okRes.json()) as any;
      expect(okBody.result.isError).toBeFalsy();
      expect(okBody.result.structuredContent.post.status).toBe('pending_approval');

      // Member cannot submit someone else's draft
      setupMcpRoleMocks({ scopes: ['draft'], role: 'member' }, (table) => {
        if (table === 'posts') {
          return createBuilder({
            data: {
              id: POST_ID,
              user_id: OTHER_USER_ID,
              status: 'draft',
              caption: 'Not mine',
              scheduled_at: null,
              media_asset_ids: [],
              platform_options: {},
            },
            error: null,
          });
        }
        return null;
      });
      const forbiddenRes = await callTool('submit_post_for_approval', { postId: POST_ID });
      const forbiddenBody = (await forbiddenRes.json()) as any;
      expect(forbiddenBody.result.isError).toBe(true);
      expect(forbiddenBody.result.content[0].text).toBe(MESSAGES_ID.FORBIDDEN);
    });

    it('withdraw_post_approval lets author withdraw pending_approval back to draft', async () => {
      setupMcpRoleMocks({ scopes: ['draft'], role: 'member' }, (table, callIdx) => {
        if (table === 'posts') {
          if (callIdx === 1) {
            return createBuilder({
              data: { id: POST_ID, user_id: USER_ID, status: 'pending_approval' },
              error: null,
            });
          }
          return createBuilder({
            data: { id: POST_ID, status: 'draft', submitted_by: null, submitted_at: null },
            error: null,
          });
        }
        return null;
      });

      const res = await callTool('withdraw_post_approval', { postId: POST_ID });
      const body = (await res.json()) as any;
      expect(body.result.isError).toBeFalsy();
      expect(body.result.structuredContent.post.status).toBe('draft');
    });

    it('approve_post rejects member role and insufficient scope, and dispatches publishNow for owner/admin', async () => {
      const pubSpy = spyOn(publisherModule, 'runScheduledPublisher').mockResolvedValue({
        claimed: 0,
        published: 0,
        failed: 0,
      } as any);

      // Missing schedule/publish scope
      setupMcpRoleMocks({ scopes: ['read', 'draft'], role: 'owner' });
      const noScopeRes = await callTool('approve_post', { postId: POST_ID, publishNow: true });
      const noScopeBody = (await noScopeRes.json()) as any;
      expect(noScopeBody.result.isError).toBe(true);
      expect(noScopeBody.result.content[0].text).toContain('insufficient scope');

      // Member role with schedule & publish scopes -> rejected with JSON-RPC tool error
      setupMcpRoleMocks({ scopes: ['schedule', 'publish'], role: 'member' });
      const memberRes = await callTool('approve_post', { postId: POST_ID, publishNow: true });
      const memberBody = (await memberRes.json()) as any;
      expect(memberBody.result.isError).toBe(true);
      expect(memberBody.result.content[0].text).toBe(MESSAGES_ID.FORBIDDEN);

      // Admin with publish scope approves with publishNow: true -> dispatches immediate publish
      setupMcpRoleMocks({ scopes: ['publish'], role: 'admin' }, (table, callIdx) => {
        if (table === 'posts') {
          if (callIdx === 1) {
            return createBuilder({
              data: {
                id: POST_ID,
                user_id: OTHER_USER_ID,
                status: 'pending_approval',
                caption: 'Approve me',
                scheduled_at: null,
                media_asset_ids: [],
                platform_options: {},
              },
              error: null,
            });
          }
          return createBuilder({
            data: { id: POST_ID, status: 'scheduled', reviewed_by: USER_ID },
            error: null,
          });
        }
        if (table === 'post_targets') {
          return createBuilder({
            data: [{ id: 'tgt-1', social_account_id: ACCOUNT_ID, platform: 'facebook', platform_options: {} }],
            error: null,
          });
        }
        if (table === 'social_accounts') {
          return createBuilder({
            data: [{ id: ACCOUNT_ID, platform: 'facebook', status: 'connected', encrypted_access_token: 'enc' }],
            error: null,
          });
        }
        return null;
      });

      const { ctx, waitUntil } = fakeExecutionCtx();
      const okRes = await callTool('approve_post', { postId: POST_ID, publishNow: true }, ctx);
      const okBody = (await okRes.json()) as any;
      expect(okBody.result.isError).toBeFalsy();
      expect(okBody.result.structuredContent.post.status).toBe('scheduled');
      expect(okBody.result.structuredContent.dispatch).toBe('immediate');
      expect(pubSpy).toHaveBeenCalledTimes(1);
      expect(waitUntil).toHaveBeenCalledTimes(2); // last_used_at + immediate publisher
    });

    it('reject_post rejects member role and lets owner/admin return post to draft with reason', async () => {
      setupMcpRoleMocks({ scopes: ['schedule'], role: 'member' });
      const memberRes = await callTool('reject_post', { postId: POST_ID, reason: 'No' });
      const memberBody = (await memberRes.json()) as any;
      expect(memberBody.result.isError).toBe(true);
      expect(memberBody.result.content[0].text).toBe(MESSAGES_ID.FORBIDDEN);

      setupMcpRoleMocks({ scopes: ['schedule'], role: 'owner' }, (table, callIdx) => {
        if (table === 'posts') {
          if (callIdx === 1) {
            return createBuilder({
              data: { id: POST_ID, status: 'pending_approval' },
              error: null,
            });
          }
          return createBuilder({
            data: { id: POST_ID, status: 'draft', rejection_reason: 'Fix CTA', reviewed_by: USER_ID },
            error: null,
          });
        }
        return null;
      });

      const okRes = await callTool('reject_post', { postId: POST_ID, reason: 'Fix CTA' });
      const okBody = (await okRes.json()) as any;
      expect(okBody.result.isError).toBeFalsy();
      expect(okBody.result.structuredContent.post.status).toBe('draft');
      expect(okBody.result.structuredContent.post.rejection_reason).toBe('Fix CTA');
    });

    it('approve_post rejects publishNow: true without publish scope', async () => {
      setupMcpRoleMocks({ scopes: ['schedule'], role: 'owner' });
      const res = await callTool('approve_post', { postId: POST_ID, publishNow: true });
      const body = (await res.json()) as any;
      expect(body.result.isError).toBe(true);
      expect(body.result.content[0].text).toContain('insufficient scope');
    });

    it('schedule_post validation failure on a draft leaves the draft fields, targets, and media unchanged', async () => {
      const mutations: Array<{ table: string; op: string }> = [];
      setupMcpRoleMocks({ scopes: ['schedule'], role: 'owner' }, (table) => {
        const track = (b: any) => {
          const origUpdate = b.update;
          const origInsert = b.insert;
          const origDelete = b.delete;
          b.update = (...args: any[]) => {
            mutations.push({ table, op: 'update' });
            return origUpdate(...args);
          };
          b.insert = (...args: any[]) => {
            mutations.push({ table, op: 'insert' });
            return origInsert(...args);
          };
          b.delete = (...args: any[]) => {
            mutations.push({ table, op: 'delete' });
            return origDelete(...args);
          };
          return b;
        };

        if (table === 'posts') {
          return track(
            createBuilder({
              data: {
                id: POST_ID,
                user_id: USER_ID,
                status: 'draft',
                caption: 'Existing draft',
                scheduled_at: null,
                media_asset_ids: [],
                platform_options: {},
              },
              error: null,
            })
          );
        }
        if (table === 'post_targets') {
          return track(
            createBuilder({
              data: [
                {
                  id: 'tgt-1',
                  social_account_id: ACCOUNT_ID,
                  platform: 'threads',
                  platform_options: {},
                },
              ],
              error: null,
            })
          );
        }
        if (table === 'social_accounts') {
          return track(
            createBuilder({
              data: [{ id: ACCOUNT_ID, platform: 'threads', status: 'connected' }],
              error: null,
            })
          );
        }
        return null;
      });

      // Exceeds threads 500-char caption limit -> validation failure
      const res = await callTool('schedule_post', {
        postId: POST_ID,
        scheduledAt: FUTURE_ISO,
        caption: 'x'.repeat(550),
      });
      const body = (await res.json()) as any;
      expect(body.result.isError).toBe(true);
      expect(mutations).toEqual([]);
    });

    it('rejects non-UUID postId with INVALID_INPUT across draft/approval/schedule tools', async () => {
      setupMcpRoleMocks({ scopes: ['draft', 'schedule', 'publish'], role: 'owner' });
      const calls: Array<[string, Record<string, unknown>]> = [
        ['schedule_post', { postId: 'not-a-uuid', scheduledAt: FUTURE_ISO }],
        ['submit_post_for_approval', { postId: 'not-a-uuid' }],
        ['withdraw_post_approval', { postId: 'not-a-uuid' }],
        ['approve_post', { postId: 'not-a-uuid' }],
        ['reject_post', { postId: 'not-a-uuid', reason: 'no' }],
      ];

      for (const [toolName, toolArgs] of calls) {
        const res = await callTool(toolName, toolArgs);
        const body = (await res.json()) as any;
        expect(body.result.isError).toBe(true);
        expect(body.result.content[0].text).toContain('must be a valid UUID');
      }
    });
  });
});
