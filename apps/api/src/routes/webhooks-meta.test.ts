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
  let createSupabaseAdminSpy: any;
  let app: Hono<any>;

  beforeEach(async () => {
    updates.length = 0;
    const builder: any = {
      update: (data: any) => { updates.push(data); return builder; },
      in: () => builder,
      eq: () => builder,
      neq: () => builder,
      select: async () => ({ data: [{ id: 'sa-1' }], error: null }),
    };
    const admin = { from: () => builder } as any;
    createSupabaseAdminSpy = spyOn(dbModule, 'createSupabaseAdmin').mockReturnValue(admin);
    const { metaWebhookRoutes } = await import('./webhooks-meta');
    app = new Hono();
    app.route('/v1/webhooks', metaWebhookRoutes);
  });

  afterEach(() => {
    createSupabaseAdminSpy?.mockRestore();
  });

  const env = {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role',
    META_APP_SECRET: 'meta-secret',
    THREADS_APP_SECRET: 'threads-secret',
    API_PUBLIC_URL: 'https://api.postinger.test',
  };

  it('rejects invalid signed_request', async () => {
    const res = await app.request('http://localhost/v1/webhooks/meta/deauthorization', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ signed_request: 'bad.payload' }),
    }, env);
    expect(res.status).toBe(400);
    expect(updates.length).toBe(0);
  });

  it('revokes matching accounts on deauthorization callback', async () => {
    const signed_request = await signPayload({ algorithm: 'HMAC-SHA256', user_id: 'meta-user-1' }, 'meta-secret');
    const res = await app.request('http://localhost/v1/webhooks/meta/deauthorization', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ signed_request }),
    }, env);
    expect(res.status).toBe(200);
    expect(updates.length).toBe(1);
    expect(updates[0].status).toBe('revoked');
    expect(updates[0].encrypted_access_token).toBeNull();
  });

  it('returns confirmation code and status URL for data deletion callback', async () => {
    const signed_request = await signPayload({ algorithm: 'HMAC-SHA256', user_id: 'meta-user-2' }, 'meta-secret');
    const res = await app.request('http://localhost/v1/webhooks/meta/data-deletion', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ signed_request }),
    }, env);
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(typeof body.confirmation_code).toBe('string');
    expect(body.url).toContain('/v1/webhooks/meta/data-deletion-status?id=');
    expect(updates.length).toBe(1);

    const statusRes = await app.request(body.url, {}, env);
    expect(statusRes.status).toBe(200);
    const statusBody = await statusRes.json() as any;
    expect(statusBody.status).toBe('completed');
  });

  it('accepts form-encoded signed_request', async () => {
    const signed_request = await signPayload({ algorithm: 'HMAC-SHA256', user_id: 'meta-user-3' }, 'meta-secret');
    const form = new FormData();
    form.set('signed_request', signed_request);
    const res = await app.request('http://localhost/v1/webhooks/meta/deauthorization', {
      method: 'POST',
      body: form,
    }, env);
    expect(res.status).toBe(200);
  });

  it('rejects forged signature', async () => {
    const signed_request = await signPayload({ algorithm: 'HMAC-SHA256', user_id: 'meta-user-4' }, 'wrong-secret');
    const res = await app.request('http://localhost/v1/webhooks/meta/data-deletion', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ signed_request }),
    }, env);
    expect(res.status).toBe(400);
    expect(updates.length).toBe(0);
  });
});
