import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { Hono } from 'hono';
import * as dbModule from '@postinger/db';

function b64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function signPayload(payload: object, secret: string): Promise<string> {
  const encodedPayload = b64url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(encodedPayload)));
  return `${b64url(sig)}.${encodedPayload}`;
}

describe('Meta webhooks', () => {
  const updates: any[] = [];
  const inserts: any[] = [];
  let createSupabaseAdminSpy: any;
  let app: Hono<any>;
  let deletionRequestRow: any = null;
  let failCompletionUpdate = false;

  beforeEach(async () => {
    updates.length = 0;
    inserts.length = 0;
    deletionRequestRow = null;
    failCompletionUpdate = false;
    const admin = {
      from: (table: string) => {
        const state: any = { table, filters: [], update: null, insert: null };
        const builder: any = {
          update: (data: any) => { state.update = data; updates.push({ table, data }); return builder; },
          insert: (data: any) => { state.insert = data; inserts.push({ table, data }); return builder; },
          delete: () => { state.delete = true; return builder; },
          select: () => builder,
          in: () => builder,
          eq: (k: string, v: any) => { state.filters.push([k, v]); return builder; },
          neq: () => builder,
          is: (k: string, v: any) => { state.filters.push([k, v]); return builder; },
          limit: () => builder,
          maybeSingle: async () => {
            if (table === 'platform_data_deletion_requests') {
              // lookup by request_hash or confirmation_code
              if (deletionRequestRow && state.filters.some((f: any) => f[0] === 'request_hash' && f[1] === deletionRequestRow.request_hash)) return { data: deletionRequestRow, error: null };
              if (deletionRequestRow && state.filters.some((f: any) => f[0] === 'confirmation_code' && f[1] === deletionRequestRow.confirmation_code)) return { data: deletionRequestRow, error: null };
              return { data: null, error: null };
            }
            return { data: null, error: null };
          },
          single: async () => {
            if (table === 'platform_data_deletion_requests') {
              deletionRequestRow = { id: 'dr-1', ...state.insert };
              return { data: { id: 'dr-1', confirmation_code: deletionRequestRow.confirmation_code, status: deletionRequestRow.status }, error: null };
            }
            return { data: null, error: null };
          },
          then: undefined,
        };
        // Make builder awaitable for updates/selects that return {data,error}
        builder.then = (resolve: any) => {
          if (table === 'social_accounts' && state.update === null) {
            const hasAuthUserFilter = state.filters.some((f: any) => f[0] === 'provider_authorizing_user_id' && f[1] === 'meta-user-1');
            const hasLegacyNull = state.filters.some((f: any) => f[0] === 'provider_authorizing_user_id' && f[1] === null);
            // mapped FB page case
            if (hasAuthUserFilter) return Promise.resolve({ data: [{ id: 'sa-page-1', workspace_id: 'ws-1', platform: 'facebook', status: 'connected', provider_authorizing_user_id: 'meta-user-1' }], error: null }).then(resolve);
            if (hasLegacyNull) return Promise.resolve({ data: [], error: null }).then(resolve);
            // default: no match
            return Promise.resolve({ data: [], error: null }).then(resolve);
          }
          if (table === 'social_accounts' && state.update) return Promise.resolve({ data: [{ id: 'sa-1' }], error: null }).then(resolve);
          if (table === 'post_targets' && state.update) return Promise.resolve({ data: [], error: null }).then(resolve);
          if (table === 'platform_data_deletion_requests' && state.update) {
            if (failCompletionUpdate && state.update.status === 'completed') {
              return Promise.resolve({ data: null, error: { message: 'database update failed' } }).then(resolve);
            }
            deletionRequestRow = { ...(deletionRequestRow || { id: 'dr-1' }), ...state.update };
            return Promise.resolve({ data: deletionRequestRow, error: null }).then(resolve);
          }
          return Promise.resolve({ data: null, error: null }).then(resolve);
        };
        return builder;
      },
    } as any;
    createSupabaseAdminSpy = spyOn(dbModule, 'createSupabaseAdmin').mockReturnValue(admin);
    const { metaWebhookRoutes } = await import('./webhooks-meta');
    app = new Hono();
    app.route('/v1/webhooks', metaWebhookRoutes);
  });

  afterEach(() => { createSupabaseAdminSpy?.mockRestore(); });

  const env = { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service-role', META_APP_SECRET: 'meta-secret', THREADS_APP_SECRET: 'threads-secret', API_PUBLIC_URL: 'https://api.postinger.test' };

  it('rejects invalid signed_request', async () => {
    const res = await app.request('http://localhost/v1/webhooks/meta/deauthorization', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ signed_request: 'bad.payload' }) }, env);
    expect(res.status).toBe(400);
  });

  it('rejects forged signature', async () => {
    const signed_request = await signPayload({ algorithm: 'HMAC-SHA256', user_id: 'meta-user-4' }, 'wrong-secret');
    const res = await app.request('http://localhost/v1/webhooks/meta/data-deletion', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ signed_request }) }, env);
    expect(res.status).toBe(400);
  });

  it('processes deauthorization and revokes matching accounts', async () => {
    const signed_request = await signPayload({ algorithm: 'HMAC-SHA256', user_id: 'meta-user-1' }, 'meta-secret');
    const res = await app.request('http://localhost/v1/webhooks/meta/deauthorization', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ signed_request }) }, env);
    expect(res.status).toBe(200);
    const socialUpdate = updates.find((u) => u.table === 'social_accounts');
    expect(socialUpdate.data.status).toBe('revoked');
    expect(socialUpdate.data.encrypted_access_token).toBeNull();
  });

  it('returns confirmation code/status URL for data deletion and tracks request', async () => {
    const signed_request = await signPayload({ algorithm: 'HMAC-SHA256', user_id: 'meta-user-2' }, 'meta-secret');
    const res = await app.request('http://localhost/v1/webhooks/meta/data-deletion', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ signed_request }) }, env);
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(typeof body.confirmation_code).toBe('string');
    expect(body.url).toContain('/v1/webhooks/meta/data-deletion-status?id=');
    const deletionRow = inserts.find((i) => i.table === 'platform_data_deletion_requests');
    expect(deletionRow.data.status).toBe('pending');

    const statusRes = await app.request(body.url, {}, env);
    expect(statusRes.status).toBe(200);
    const statusBody = await statusRes.json() as any;
    expect(statusBody.status).toBe('completed');
  });

  it('never reports deletion completed when the completion status write fails', async () => {
    failCompletionUpdate = true;
    const signed_request = await signPayload({ algorithm: 'HMAC-SHA256', user_id: 'meta-user-2' }, 'meta-secret');
    const res = await app.request('http://localhost/v1/webhooks/meta/data-deletion', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ signed_request }) }, env);
    expect(res.status).toBe(500);
    expect(deletionRequestRow.status).toBe('failed');
    const statusRes = await app.request(`http://localhost/v1/webhooks/meta/data-deletion-status?id=${deletionRequestRow.confirmation_code}`, {}, env);
    expect((await statusRes.json() as any).status).toBe('failed');
  });

  it('returns 404 for unknown confirmation code', async () => {
    const res = await app.request('http://localhost/v1/webhooks/meta/data-deletion-status?id=unknown', {}, env);
    expect(res.status).toBe(404);
  });

  it('accepts form-encoded signed_request', async () => {
    const signed_request = await signPayload({ algorithm: 'HMAC-SHA256', user_id: 'meta-user-3' }, 'meta-secret');
    const form = new FormData();
    form.set('signed_request', signed_request);
    const res = await app.request('http://localhost/v1/webhooks/meta/deauthorization', { method: 'POST', body: form }, env);
    expect(res.status).toBe(200);
  });
});
