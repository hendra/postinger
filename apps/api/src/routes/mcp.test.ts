import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@postinger/db';
import { app } from '../index';
import { TEST_ENV, USER_ID, createBuilder } from '../test/helpers';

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
    expect(names).toEqual(expect.arrayContaining(['list_social_accounts','list_posts','get_content_calendar','get_post_analytics','generate_caption','create_scheduled_post_placeholder','create_draft','schedule_post','media_import_url']));
    expect(names).toHaveLength(9);
    const draft = listBody.result.tools.find((t: any) => t.name === 'create_draft');
    const placeholder = listBody.result.tools.find((t: any) => t.name === 'create_scheduled_post_placeholder');
    expect(draft.description).toContain('[DEPRECATED');
    expect(draft.inputSchema).toEqual(placeholder.inputSchema);
    expect(draft.annotations).toEqual(placeholder.annotations);
    expect(draft.inputSchema.additionalProperties).toBe(false);
    expect(listBody.result.tools.find((t:any)=>t.name==='list_posts').inputSchema.properties.limit.type).toBe('integer');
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
});
