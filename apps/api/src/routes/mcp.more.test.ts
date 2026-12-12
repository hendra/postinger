import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@jadwaloka/db';
import { app } from '../index';
import { TEST_ENV, USER_ID, createBuilder } from '../test/helpers';
import { classifyMcpPath } from '../lib/mcp-path';

const mockGetUser = mock();
const mockFrom = mock();

function setupDbSpies() {
  mockGetUser.mockReset();
  mockFrom.mockReset();
  spyOn(dbModule, 'createSupabaseAdmin').mockImplementation((() => ({ auth: { getUser: mockGetUser }, from: mockFrom })) as any);
  spyOn(dbModule, 'createSupabaseUser').mockImplementation((() => ({ from: mockFrom })) as any);
}

const WS_ID = 'ws-1';
const TOKEN_ID = 'tok-1';
const RAW_TOKEN = 'pst_abcdefghijklmnopqrstuvwxyzABCDEFGH123456';

function mockTokenAuth(scopes: string[], tokenOverrides: Record<string, unknown> = {}) {
  mockFrom.mockImplementation((table: string) => {
    if (table === 'workspace_agent_tokens') {
      const b: any = createBuilder({ data: null, error: null });
      b.maybeSingle = mock().mockResolvedValue({
        data: { id: TOKEN_ID, workspace_id: WS_ID, created_by: USER_ID, scopes, expires_at: null, revoked_at: null, ...tokenOverrides },
        error: null,
      });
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

function makeReq(url: string, init: RequestInit) {
  return app.request(url, init, TEST_ENV);
}

const INIT = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } };

describe('MCP origin validation and middleware ordering', () => {
  beforeEach(() => { setupDbSpies(); mockTokenAuth(['read', 'draft', 'schedule']); });
  afterEach(() => { mock.restore(); });

  it('allows missing Origin for POST and does not require auth for OPTIONS preflight', async () => {
    const post = await makeReq('http://localhost/v1/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` }, body: JSON.stringify(INIT) });
    expect(post.status).toBe(200);

    mockFrom.mockClear();
    const preflight = await makeReq('http://localhost/v1/mcp', { method: 'OPTIONS', headers: { Origin: 'https://app.jadwaloka.id', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID' } });
    expect(preflight.status).toBe(204);
    expect(mockFrom).not.toHaveBeenCalled();
    expect(preflight.headers.get('access-control-allow-origin')).toBe('https://app.jadwaloka.id');
  });

  it('rejects disallowed Origin before CORS/auth/DB across methods', async () => {
    const methods = ['OPTIONS','GET','POST','DELETE','PUT','PATCH','HEAD'];
    for (const method of methods) {
      mockFrom.mockClear();
      const res = await makeReq('http://localhost/v1/mcp', { method, headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: method === 'POST' ? JSON.stringify(INIT) : undefined });
      expect(res.status).toBe(403);
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
      expect(mockFrom).not.toHaveBeenCalled();
    }
  });

  it('rejects malformed Origin and DNS-rebinding patterns', async () => {
    const badOrigins = ['null', 'not-a-url', 'https://app.jadwaloka.id/path', 'http://169.254.169.254', 'http://app.localhost:3000', 'http://app.jadwaloka.id'];
    for (const origin of badOrigins) {
      mockFrom.mockClear();
      const res = await makeReq('http://localhost/v1/mcp', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` }, body: JSON.stringify(INIT) });
      expect(res.status).toBe(403);
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
      expect(mockFrom).not.toHaveBeenCalled();
    }
  });

  it('keeps non-MCP CORS behavior unchanged', async () => {
    const allowed = await makeReq('http://localhost/v1/health', { method: 'OPTIONS', headers: { Origin: 'https://app.jadwaloka.id', 'Access-Control-Request-Method': 'GET' } });
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get('access-control-allow-origin')).toBe('https://app.jadwaloka.id');

    const disallowed = await makeReq('http://localhost/v1/health', { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'GET' } });
    // existing global cors returns '' for disallowed origin; behavior preserved (no 403 boundary like MCP)
    expect(disallowed.status).toBe(204);
    expect(disallowed.headers.get('access-control-allow-origin')).not.toBe('https://evil.example');
  });
});

describe('MCP path normalization/adversarial matrix', () => {
  beforeEach(() => { setupDbSpies(); mockTokenAuth(['read']); });
  afterEach(() => { mock.restore(); });

  const cases: Array<{ url: string; method?: string; trustedStatus: number; untrustedStatus: number; authExpected: boolean; note: string }> = [
    { url: 'http://localhost/v1/mcp', method: 'POST', trustedStatus: 200, untrustedStatus: 403, authExpected: true, note: 'exact' },
    { url: 'http://localhost/v1/mcp/', method: 'POST', trustedStatus: 404, untrustedStatus: 403, authExpected: false, note: 'trailing slash' },
    { url: 'http://localhost/v1/mcp/tools', method: 'POST', trustedStatus: 404, untrustedStatus: 403, authExpected: false, note: 'subpath' },
    { url: 'http://localhost/v1/mcp//tools', method: 'POST', trustedStatus: 404, untrustedStatus: 403, authExpected: false, note: 'dup slash subpath' },
    { url: 'http://localhost/v1/mcp%2f', method: 'POST', trustedStatus: 404, untrustedStatus: 403, authExpected: false, note: 'encoded slash' },
    { url: 'http://localhost/v1/mcp%2ftools', method: 'POST', trustedStatus: 404, untrustedStatus: 403, authExpected: false, note: 'encoded slash subpath' },
    { url: 'http://localhost/v1%2fmcp', method: 'POST', trustedStatus: 404, untrustedStatus: 403, authExpected: false, note: 'encoded slash prefix' },
    { url: 'http://localhost/v1/mcp%5ctools', method: 'POST', trustedStatus: 404, untrustedStatus: 403, authExpected: false, note: 'encoded backslash' },
    { url: 'http://localhost/v1//mcp', method: 'POST', trustedStatus: 404, untrustedStatus: 403, authExpected: false, note: 'duplicate slash' },
    { url: 'http://localhost/v1/MCP', method: 'POST', trustedStatus: 404, untrustedStatus: 404, authExpected: false, note: 'case' },
    { url: 'http://localhost/v1/Mcp', method: 'POST', trustedStatus: 404, untrustedStatus: 404, authExpected: false, note: 'case mixed' },
    { url: 'http://localhost/v1/mcp?foo=bar', method: 'POST', trustedStatus: 200, untrustedStatus: 403, authExpected: true, note: 'query' },
    { url: 'http://localhost/v1/mcp/?foo=bar', method: 'POST', trustedStatus: 404, untrustedStatus: 403, authExpected: false, note: 'trailing slash query' },
  ];

  for (const tc of cases) {
    it(`classifies ${tc.note} (${tc.url})`, async () => {
      mockFrom.mockClear(); mockTokenAuth(['read']);
      const trusted = await makeReq(tc.url, { method: tc.method ?? 'POST', headers: { Origin: 'https://app.jadwaloka.id', 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` }, body: JSON.stringify(INIT) });
      expect(trusted.status).toBe(tc.trustedStatus);
      if (!tc.authExpected) expect(mockFrom).not.toHaveBeenCalled();

      mockFrom.mockClear(); mockTokenAuth(['read']);
      const untrusted = await makeReq(tc.url, { method: tc.method ?? 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` }, body: JSON.stringify(INIT) });
      expect(untrusted.status).toBe(tc.untrustedStatus);
      expect(untrusted.headers.get('access-control-allow-origin')).toBeNull();
      expect(mockFrom).not.toHaveBeenCalled();
    });
  }

  it('rejects encoded separators/ambiguous forms with trusted origin as 404 and no auth', async () => {
    const paths = ['/v1/mcp%2f', '/v1/mcp%2ftools', '/v1%2fmcp', '/v1/mcp%5ctools', '/v1//mcp'];
    for (const p of paths) {
      mockFrom.mockClear(); mockTokenAuth(['read']);
      const res = await makeReq(`http://localhost${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` }, body: JSON.stringify(INIT) });
      expect([404]).toContain(res.status);
      expect(mockFrom).not.toHaveBeenCalled();
    }
  });

  it('handles dot-segment and encoded-unreserved normalized paths safely', async () => {
    // These may be normalized by the URL parser before reaching the server; we assert no bypass.
    // Dot-segment forms whose URL pathname canonicalizes to /v1/mcp remain exact MCP.
    // Encoded token aliases (e.g. %6d) keep a noncanonical URL pathname and must be rejected as ambiguous.
    const normalizedCases = [
      { url: 'http://localhost/v1/./mcp', expected: 200 },
      { url: 'http://localhost/v1/foo/../mcp', expected: 200 },
      { url: 'http://localhost/v1/%2e/mcp', expected: 200 },
      { url: 'http://localhost/v1/foo/%2e%2e/mcp', expected: 200 },
    ];
    for (const tc of normalizedCases) {
      mockFrom.mockClear(); mockTokenAuth(['read']);
      const res = await makeReq(tc.url, { method: 'POST', headers: { Origin: 'https://app.jadwaloka.id', 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` }, body: JSON.stringify(INIT) });
      expect(res.status).toBe(tc.expected);
    }
  });

  it('rejects noncanonical encoded MCP token aliases (raw URL canonicality) as ambiguous', async () => {
    const paths = [
      '/v1/m%63p',       // mixed-case encoding in token (W13)
      '/v1/m%63p/tools', // mixed-case encoding in token + subpath
      '/v1/%6dcp',       // encoded unreserved 'm'
      '/v1/mc%70',       // encoded unreserved 'p'
      '/v1/%4d%43%50',   // encoded uppercase MCP token
    ];
    for (const p of paths) {
      mockFrom.mockClear(); mockTokenAuth(['read']);
      const trusted = await makeReq(`http://localhost${p}`, {
        method: 'POST',
        headers: { Origin: 'https://app.jadwaloka.id', 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` },
        body: JSON.stringify(INIT),
      });
      expect(trusted.status).toBe(404);
      expect(mockFrom).not.toHaveBeenCalled();

      mockFrom.mockClear(); mockTokenAuth(['read']);
      const untrusted = await makeReq(`http://localhost${p}`, {
        method: 'POST',
        headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` },
        body: JSON.stringify(INIT),
      });
      expect(untrusted.status).toBe(403);
      expect(untrusted.headers.get('access-control-allow-origin')).toBeNull();
      expect(mockFrom).not.toHaveBeenCalled();
    }
  });
});

describe('MCP protocol conformance', () => {
  beforeEach(() => { setupDbSpies(); mockTokenAuth(['read']); });
  afterEach(() => { mock.restore(); });

  it('negotiates initialize version and defaults omitted MCP-Protocol-Version to 2025-03-26', async () => {
    const res = await makeReq('http://localhost/v1/mcp', { method: 'POST', headers: { Origin: 'https://app.jadwaloka.id', 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` }, body: JSON.stringify({ jsonrpc:'2.0', id:1, method:'initialize', params:{ protocolVersion:'2024-11-05', capabilities:{} } }) });
    const body = await res.json() as any;
    expect(body.result.protocolVersion).toBe('2025-06-18');

    mockFrom.mockClear(); mockTokenAuth(['read']);
    const list = await makeReq('http://localhost/v1/mcp', { method: 'POST', headers: { Origin: 'https://app.jadwaloka.id', 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` }, body: JSON.stringify({ jsonrpc:'2.0', id:2, method:'tools/call', params:{ name:'list_social_accounts', arguments:{} } }) });
    const listBody = await list.json() as any;
    expect(listBody.result.structuredContent).toBeUndefined(); // omitted header => 2025-03-26
  });

  it('rejects unsupported MCP-Protocol-Version and notifications return 202', async () => {
    const bad = await makeReq('http://localhost/v1/mcp', { method: 'POST', headers: { Origin: 'https://app.jadwaloka.id', 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}`, 'MCP-Protocol-Version': '2024-11-05' }, body: JSON.stringify({ jsonrpc:'2.0', id:1, method:'tools/list' }) });
    expect(bad.status).toBe(400);
    const badBody = await bad.json() as any;
    expect(badBody.error.code).toBe(-32600);

    const notif = await makeReq('http://localhost/v1/mcp', { method: 'POST', headers: { Origin: 'https://app.jadwaloka.id', 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}`, 'MCP-Protocol-Version': '2025-06-18' }, body: JSON.stringify({ jsonrpc:'2.0', method:'notifications/initialized', params:{} }) });
    expect(notif.status).toBe(202);
    expect(await notif.text()).toBe('');
  });

  it('handles malformed JSON, batch rejection, unknown method, and missing tool name', async () => {
    const malformed = await makeReq('http://localhost/v1/mcp', { method: 'POST', headers: { Origin: 'https://app.jadwaloka.id', 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` }, body: '{' });
    expect(malformed.status).toBe(400);
    expect((await malformed.json() as any).error.code).toBe(-32700);

    const batch = await makeReq('http://localhost/v1/mcp', { method: 'POST', headers: { Origin: 'https://app.jadwaloka.id', 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` }, body: JSON.stringify([{ jsonrpc:'2.0', id:1, method:'ping' }]) });
    expect(batch.status).toBe(400);
    expect((await batch.json() as any).error.code).toBe(-32600);

    const unknown = await makeReq('http://localhost/v1/mcp', { method: 'POST', headers: { Origin: 'https://app.jadwaloka.id', 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}`, 'MCP-Protocol-Version': '2025-06-18' }, body: JSON.stringify({ jsonrpc:'2.0', id:9, method:'foo/bar' }) });
    expect(unknown.status).toBe(200);
    expect((await unknown.json() as any).error.code).toBe(-32601);

    const missingName = await makeReq('http://localhost/v1/mcp', { method: 'POST', headers: { Origin: 'https://app.jadwaloka.id', 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}`, 'MCP-Protocol-Version': '2025-06-18' }, body: JSON.stringify({ jsonrpc:'2.0', id:10, method:'tools/call', params:{} }) });
    expect(missingName.status).toBe(200);
    expect((await missingName.json() as any).error.code).toBe(-32602);
  });

  it('returns 405 for GET/DELETE and 406 for incompatible Accept', async () => {
    const get = await makeReq('http://localhost/v1/mcp', { method: 'GET', headers: { Origin: 'https://app.jadwaloka.id', Authorization: `Bearer ${RAW_TOKEN}` } });
    expect(get.status).toBe(405);
    expect(get.headers.get('allow')).toContain('POST');

    const badAccept = await makeReq('http://localhost/v1/mcp', { method: 'POST', headers: { Origin: 'https://app.jadwaloka.id', Authorization: `Bearer ${RAW_TOKEN}`, Accept: 'text/plain', 'Content-Type': 'application/json' }, body: JSON.stringify(INIT) });
    expect(badAccept.status).toBe(406);
  });
});

describe('MCP double-encoding and malformed-encoding fail-closed classification', () => {
  beforeEach(() => { setupDbSpies(); mockTokenAuth(['read']); });
  afterEach(() => { mock.restore(); });

  const ambiguousPaths = [
    '/v1/%256dcp',
    '/v1/%25256dcp',
    '/v1/mcp%252f',
    '/v1/mcp%252ftools',
    '/v1%252fmcp',
    '/v1/%256d%2563%2570',
    '/v1/mcp%252e%252e%2ftools',
    '/v1/%252e%252e/%256dcp',
    '/v1/mcp%252f%252e%252e%2fmcp',
    '/v1/mcp%00',
    '/v1/mcp%2',
    '/v1/mcp%',
    '/v1/mcp%E0%A4%A',
  ];

  for (const p of ambiguousPaths) {
    it(`rejects ambiguous/double-encoded path ${p}`, async () => {
      mockFrom.mockClear(); mockTokenAuth(['read']);
      const trusted = await makeReq(`http://localhost${p}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` },
        body: JSON.stringify(INIT),
      });
      expect(trusted.status).toBe(404);
      expect(mockFrom).not.toHaveBeenCalled();

      mockFrom.mockClear(); mockTokenAuth(['read']);
      const untrusted = await makeReq(`http://localhost${p}`, {
        method: 'POST',
        headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` },
        body: JSON.stringify(INIT),
      });
      expect(untrusted.status).toBe(403);
      expect(untrusted.headers.get('access-control-allow-origin')).toBeNull();
      expect(mockFrom).not.toHaveBeenCalled();
    });
  }

  it('rejects malformed percent and invalid UTF-8 MCP-plausible paths fail-closed', async () => {
    const paths = ['/v1/%256dcp%zz', '/v1/%256dcp%E2%28%A1', '/v1/mcp%80', '/v1/mcp%C0%AF'];
    for (const p of paths) {
      mockFrom.mockClear(); mockTokenAuth(['read']);
      const res = await makeReq(`http://localhost${p}`, {
        method: 'POST',
        headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` },
        body: JSON.stringify(INIT),
      });
      expect(res.status).toBe(403);
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
      expect(mockFrom).not.toHaveBeenCalled();
    }
  });

  it('keeps legitimate non-MCP routes unaffected', async () => {
    mockFrom.mockClear();
    const health = await makeReq('http://localhost/v1/health', { method: 'GET', headers: { Origin: 'https://evil.example' } });
    // global CORS path (non-MCP) - should not be MCP 403 boundary; health route returns 200
    expect(health.status).not.toBe(403);

    mockFrom.mockClear();
    const posts = await makeReq('http://localhost/v1/posts', { method: 'OPTIONS', headers: { Origin: 'https://app.jadwaloka.id', 'Access-Control-Request-Method': 'GET' } });
    expect(posts.status).toBe(204);
  });
});

describe('MCP arbitrary-depth nested encoding fail-closed classification', () => {
  beforeEach(() => { setupDbSpies(); mockTokenAuth(['read']); });
  afterEach(() => { mock.restore(); });

  const nestedMcpEncodings = [
    '/v1/%2525256dcp',                    // 4 layers deep
    '/v1/%25252525256dcp',                // 6 layers deep
    '/v1/%2525252525252525256dcp',        // 10 layers deep (arbitrary depth)
    '/v1/%252525252525252525252525256dcp', // 14 layers deep
  ];

  for (const p of nestedMcpEncodings) {
    it(`rejects arbitrarily nested MCP encoding ${p}`, async () => {
      // trusted origin: 404 after Origin validation, no auth/db
      mockFrom.mockClear(); mockTokenAuth(['read']);
      const trusted = await makeReq(`http://localhost${p}`, {
        method: 'POST',
        headers: { Origin: 'https://app.jadwaloka.id', 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` },
        body: JSON.stringify(INIT),
      });
      expect(trusted.status).toBe(404);
      expect(mockFrom).not.toHaveBeenCalled();

      // missing origin: 404, no auth/db
      mockFrom.mockClear(); mockTokenAuth(['read']);
      const missingOrigin = await makeReq(`http://localhost${p}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` },
        body: JSON.stringify(INIT),
      });
      expect(missingOrigin.status).toBe(404);
      expect(mockFrom).not.toHaveBeenCalled();

      // untrusted origin: 403 before CORS/auth/db
      mockFrom.mockClear(); mockTokenAuth(['read']);
      const untrusted = await makeReq(`http://localhost${p}`, {
        method: 'POST',
        headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` },
        body: JSON.stringify(INIT),
      });
      expect(untrusted.status).toBe(403);
      expect(untrusted.headers.get('access-control-allow-origin')).toBeNull();
      expect(mockFrom).not.toHaveBeenCalled();
    });
  }

  it('rejects nested-encoded MCP separator and subpaths at arbitrary depth', async () => {
    const paths = [
      '/v1/mcp%2525252ftools',            // nested-encoded slash (separator), deep
      '/v1/mcp%25252525252ftools',        // deeper nested-encoded slash
      '/v1%2525252fmcp',                  // nested-encoded prefix separator
      '/v1%25252525252fmcp',              // deeper nested-encoded prefix separator
      '/v1/%2525256dcp%2525252ftools',    // nested m + nested separator
      '/v1/%25252525256dcp/tools',        // nested m, plain subpath separator
      '/v1/mcp%2525252e%2525252e%2ftools', // nested dot segments
    ];
    for (const p of paths) {
      mockFrom.mockClear(); mockTokenAuth(['read']);
      const trusted = await makeReq(`http://localhost${p}`, { method: 'POST', headers: { Origin: 'https://app.jadwaloka.id', 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` }, body: JSON.stringify(INIT) });
      expect(trusted.status).toBe(404);
      expect(mockFrom).not.toHaveBeenCalled();

      mockFrom.mockClear(); mockTokenAuth(['read']);
      const untrusted = await makeReq(`http://localhost${p}`, { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` }, body: JSON.stringify(INIT) });
      expect(untrusted.status).toBe(403);
      expect(untrusted.headers.get('access-control-allow-origin')).toBeNull();
      expect(mockFrom).not.toHaveBeenCalled();
    }
  });

  it('rejects mixed encoded/unencoded components, encoded dot-segments, encoded backslashes, null bytes', async () => {
    const paths = [
      '/v1/%256dcp/tools',                // mixed: encoded m, plain /tools
      '/v1/mcp/%74ools',                  // mixed: plain mcp, encoded t
      '/v1/mcp%255c',                     // nested-encoded backslash
      '/v1/mcp%255ctools',                // nested-encoded backslash + segment
      '/v1/mcp%2500',                     // nested-encoded null
      '/v1/%256dcp%2500',                 // nested m + nested null
    ];
    for (const p of paths) {
      mockFrom.mockClear(); mockTokenAuth(['read']);
      const trusted = await makeReq(`http://localhost${p}`, { method: 'POST', headers: { Origin: 'https://app.jadwaloka.id', 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` }, body: JSON.stringify(INIT) });
      expect(trusted.status).toBe(404);
      expect(mockFrom).not.toHaveBeenCalled();

      mockFrom.mockClear(); mockTokenAuth(['read']);
      const untrusted = await makeReq(`http://localhost${p}`, { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` }, body: JSON.stringify(INIT) });
      expect(untrusted.status).toBe(403);
      expect(untrusted.headers.get('access-control-allow-origin')).toBeNull();
      expect(mockFrom).not.toHaveBeenCalled();
    }
  });

  it('rejects malformed percent and invalid UTF-8 with missing and untrusted origins', async () => {
    const paths = [
      '/v1/%256dcp%zz',
      '/v1/%256dcp%E2%28%A1',
      '/v1/mcp%80',
      '/v1/mcp%C0%AF',
      '/v1/%25256dcp%2',                  // nested + truncated percent
      '/v1/%2525256dcp%',                 // deep nested + bare percent
    ];
    for (const p of paths) {
      const headerCases: Array<Record<string, string>> = [
        { Origin: 'https://evil.example', 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` },
        { 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` },
      ];
      for (const headers of headerCases) {
        mockFrom.mockClear(); mockTokenAuth(['read']);
        const res = await makeReq(`http://localhost${p}`, { method: 'POST', headers, body: JSON.stringify(INIT) });
        const expected = ('Origin' in headers) ? 403 : 404;
        expect(res.status).toBe(expected);
        if ('Origin' in headers) expect(res.headers.get('access-control-allow-origin')).toBeNull();
        expect(mockFrom).not.toHaveBeenCalled();
      }
    }
  });

  it('handles encoded dot-segments that normalize to exact MCP (origin still validated)', async () => {
    const cases = [
      'http://localhost/v1/%2e/mcp',
      'http://localhost/v1/%2e%2e/v1/mcp',
      'http://localhost/v1/foo/%2e%2e/mcp',
    ];
    for (const url of cases) {
      mockFrom.mockClear(); mockTokenAuth(['read']);
      const trusted = await makeReq(url, { method: 'POST', headers: { Origin: 'https://app.jadwaloka.id', 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` }, body: JSON.stringify(INIT) });
      expect(trusted.status).toBe(200);

      mockFrom.mockClear(); mockTokenAuth(['read']);
      const untrusted = await makeReq(url, { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` }, body: JSON.stringify(INIT) });
      expect(untrusted.status).toBe(403);
      expect(untrusted.headers.get('access-control-allow-origin')).toBeNull();
      expect(mockFrom).not.toHaveBeenCalled();
    }
  });

  it('does not false-positive on unrelated percent-encoded non-MCP API paths', async () => {
    // These paths contain percent-encoding but do not target /v1/mcp.
    const cases = [
      { url: 'http://localhost/v1/health%2Fcheck', method: 'GET' },
      { url: 'http://localhost/v1/posts%20list', method: 'GET' },
      { url: 'http://localhost/v1/posts?page=1&cursor=abc%3D%3D', method: 'GET' },
      { url: 'http://localhost/v1/templates?name=foo%20bar', method: 'GET' },
    ];
    for (const tc of cases) {
      mockFrom.mockClear();
      const res = await makeReq(tc.url, { method: tc.method, headers: { Origin: 'https://evil.example' } });
      // Must not be rejected by MCP boundary (403 is MCP-only here). Non-MCP CORS may vary.
      expect(res.status).not.toBe(403);
      // Must not trigger MCP token-lookup side effects.
      const tables = mockFrom.mock.calls.map((c: any[]) => c[0]);
      expect(tables).not.toContain('workspace_agent_tokens');
    }

    // Also verify a normal encoded non-MCP route still gets normal CORS treatment.
    mockFrom.mockClear();
    const preflight = await makeReq('http://localhost/v1/posts?tag=foo%20bar', {
      method: 'OPTIONS',
      headers: { Origin: 'https://app.jadwaloka.id', 'Access-Control-Request-Method': 'GET' },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('https://app.jadwaloka.id');
  });
});

describe('MCP classifier linear-time adversarial cases', () => {
  beforeEach(() => { setupDbSpies(); mockTokenAuth(['read']); });
  afterEach(() => { mock.restore(); });

  function nestedMcpPath(depth: number): string {
    // Produces /v1/%25...256dcp with `depth` %25-nesting layers around 'm' (%6d).
    // depth=1 => %6d, depth=2 => %256d, depth=3 => %25256d, etc.
    let token = '6d';
    for (let i = 1; i < depth; i++) token = '25' + token;
    return `/v1/%${token}cp`;
  }

  it('classifies deeply nested MCP encodings as ambiguous (no fixed depth limit)', () => {
    for (const depth of [1, 2, 5, 10, 20, 50, 100, 200, 500]) {
      const p = nestedMcpPath(depth);
      expect(classifyMcpPath('/other', `http://localhost${p}`)).toBe('ambiguous');
    }
  });

  it('scales approximately linearly on increasing nested-encoding input sizes', () => {
    const sizes = [64, 256, 1024];
    const iterations = 300;
    const timings: Array<{ size: number; ms: number }> = [];

    for (const depth of sizes) {
      const p = nestedMcpPath(depth);
      const url = `http://localhost${p}`;
      // warmup
      for (let i = 0; i < 20; i++) classifyMcpPath('/other', url);
      const start = performance.now();
      for (let i = 0; i < iterations; i++) classifyMcpPath('/other', url);
      const ms = performance.now() - start;
      timings.push({ size: p.length, ms });
      expect(classifyMcpPath('/other', url)).toBe('ambiguous');
    }

    // Absolute safety bound: even the largest input should complete quickly.
    const largest = timings[timings.length - 1];
    expect(largest.ms).toBeLessThan(500);

    // Linear-scaling sanity check (generous): 16x input growth should not cause quadratic blow-up.
    // Quadratic would be ~256x slower; allow up to 60x to avoid flake on noisy runners.
    const smallest = timings[0];
    if (smallest.ms > 0) {
      const ratio = largest.ms / smallest.ms;
      expect(ratio).toBeLessThan(60);
    }
  });

  it('rejects near-limit deep nested encoding at composed boundary (no downstream work)', async () => {
    // Near MAX_PATHNAME_LENGTH (4096): depth ~2000 gives ~4004 chars.
    const p = nestedMcpPath(2000);
    expect(p.length).toBeLessThan(4096);
    expect(p.length).toBeGreaterThan(3000);
    expect(classifyMcpPath('/other', `http://localhost${p}`)).toBe('ambiguous');

    mockFrom.mockClear(); mockTokenAuth(['read']);
    const trusted = await makeReq(`http://localhost${p}`, {
      method: 'POST',
      headers: { Origin: 'https://app.jadwaloka.id', 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` },
      body: JSON.stringify(INIT),
    });
    expect(trusted.status).toBe(404);
    expect(mockFrom).not.toHaveBeenCalled();

    mockFrom.mockClear(); mockTokenAuth(['read']);
    const missingOrigin = await makeReq(`http://localhost${p}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` },
      body: JSON.stringify(INIT),
    });
    expect(missingOrigin.status).toBe(404);
    expect(mockFrom).not.toHaveBeenCalled();

    mockFrom.mockClear(); mockTokenAuth(['read']);
    const untrusted = await makeReq(`http://localhost${p}`, {
      method: 'POST',
      headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json', Authorization: `Bearer ${RAW_TOKEN}` },
      body: JSON.stringify(INIT),
    });
    expect(untrusted.status).toBe(403);
    expect(untrusted.headers.get('access-control-allow-origin')).toBeNull();
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('handles long non-MCP percent-encoded paths without false positive and within linear budget', () => {
    // Long but non-MCP path with percent encoding: should classify as none quickly.
    const segment = 'a%20b%2Fc%3D'; // encoded space/slash/=, not MCP
    const longPath = '/v1/posts/' + segment.repeat(200);
    expect(longPath.length).toBeGreaterThan(1000);
    const start = performance.now();
    for (let i = 0; i < 500; i++) classifyMcpPath('/other', `http://localhost${longPath}`);
    const ms = performance.now() - start;
    expect(classifyMcpPath('/other', `http://localhost${longPath}`)).toBe('none');
    expect(ms).toBeLessThan(500);
  });
});
