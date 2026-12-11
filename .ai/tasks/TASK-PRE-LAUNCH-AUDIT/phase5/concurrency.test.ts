import { test, expect } from 'bun:test';

const SB = 'http://127.0.0.1:54321';
const API = 'http://127.0.0.1:8789';
const service = (await Bun.file('/tmp/opencode/supa_service.txt').text()).trim();
const anon = (await Bun.file('/tmp/opencode/supa_anon.txt').text()).trim();
const adminHeaders = { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json', Prefer: 'return=representation' };

async function admin(path: string, init: RequestInit = {}) {
  const r = await fetch(`${SB}${path}`, { ...init, headers: { ...adminHeaders, ...(init.headers as Record<string, string> | undefined) } });
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${init.method ?? 'GET'} ${path} ${r.status}: ${JSON.stringify(body)}`);
  return body;
}

test('concurrent Free token creation cannot exceed persisted plan cap', async () => {
  expect((await fetch(`${SB}/auth/v1/health`)).ok).toBe(true);
  const email = `p5-token-race-${Date.now()}@example.com`;
  const password = 'Password123!';
  const user = await admin('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password, email_confirm: true }) });
  let workspaceId = '';
  try {
    workspaceId = (await admin(`/rest/v1/workspaces?select=id&owner_user_id=eq.${user.id}&is_personal=is.true`))[0].id;
    const signedIn = await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: anon, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) }).then((r) => r.json());
    expect(signedIn.access_token).toBeTruthy();
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => fetch(`${API}/v1/workspaces/${workspaceId}/agent-tokens`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${signedIn.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: `Concurrent token ${i}`, scopes: ['read'] }),
    }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }))));
    const created = await admin(`/rest/v1/workspace_agent_tokens?select=id,revoked_at&workspace_id=eq.${workspaceId}&revoked_at=is.null`);
    expect(created).toHaveLength(5);
    expect(results.filter((r) => r.status === 201)).toHaveLength(5);
    expect(results.filter((r) => r.status === 409)).toHaveLength(7);
  } finally {
    if (workspaceId) await admin(`/rest/v1/workspaces?id=eq.${workspaceId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    await admin(`/auth/v1/admin/users/${user.id}`, { method: 'DELETE' });
  }
});
