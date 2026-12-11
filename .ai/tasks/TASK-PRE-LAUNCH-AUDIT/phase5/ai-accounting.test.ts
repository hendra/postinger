import { test, expect } from 'bun:test';
const SB = 'http://127.0.0.1:54321', API = 'http://127.0.0.1:8789';
const service = (await Bun.file('/tmp/opencode/supa_service.txt').text()).trim();
const anon = (await Bun.file('/tmp/opencode/supa_anon.txt').text()).trim();
const headers = { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json', Prefer: 'return=representation' };
async function admin(path: string, init: RequestInit = {}) {
  const r = await fetch(`${SB}${path}`, { ...init, headers: { ...headers, ...(init.headers as Record<string, string> | undefined) } });
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${path} ${r.status}: ${JSON.stringify(body)}`);
  return body;
}

test('REST and MCP AI generation consume the same billing-account credit ledger', async () => {
  expect((await fetch(`${SB}/auth/v1/health`)).ok).toBe(true);
  const email = `p5-ai-shared-${Date.now()}@example.com`, password = 'Password123!';
  const user = await admin('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password, email_confirm: true }) });
  let workspaceId = '', billingId = '';
  try {
    const workspace = (await admin(`/rest/v1/workspaces?select=id,billing_account_id&owner_user_id=eq.${user.id}&is_personal=is.true`))[0];
    workspaceId = workspace.id;
    billingId = workspace.billing_account_id;
    const session = await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: anon, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) }).then((r) => r.json());
    const restResult = await fetch(`${API}/v1/ai/caption`, { method: 'POST', headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ topic: 'REST shared ledger', language: 'id', tone: 'santai', platforms: [], keywords: '', outputSize: 'short' }) });
    expect(restResult.status).toBe(200);
    expect((await restResult.json()).caption).toContain('Caption sintetis');

    const tokenResponse = await fetch(`${API}/v1/workspaces/${workspaceId}/agent-tokens`, { method: 'POST', headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'AI shared credit test', scopes: ['draft'] }) });
    expect(tokenResponse.status).toBe(201);
    const { rawToken } = await tokenResponse.json();
    const mcpResult = await fetch(`${API}/v1/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${rawToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'generate_caption', arguments: { prompt: 'MCP shared ledger', tone: 'santai' } } }) });
    expect(mcpResult.status).toBe(200);
    expect((await mcpResult.json()).result.isError).toBeFalsy();

    const consumed = await admin(`/rest/v1/billing_ai_credit_reservations?select=id,amount,status,billing_account_id&billing_account_id=eq.${billingId}&status=eq.consumed`);
    expect(consumed.reduce((sum: number, row: { amount: number }) => sum + row.amount, 0)).toBe(2);
  } finally {
    if (billingId) await admin(`/rest/v1/billing_ai_credit_reservations?billing_account_id=eq.${billingId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    if (workspaceId) await admin(`/rest/v1/workspaces?id=eq.${workspaceId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    await admin(`/auth/v1/admin/users/${user.id}`, { method: 'DELETE' });
  }
});
