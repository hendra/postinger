import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { Hono } from 'hono';

// Mock auth/workspace middleware to inject test context.
mock.module('../middleware/auth', () => ({
  authMiddleware: async (c: any, next: any) => { await next(); },
}));
mock.module('../lib/workspace', () => ({
  workspaceMiddleware: async (c: any, next: any) => { await next(); },
}));

const insertPayment = mock(async (_row: any): Promise<{ error: any }> => ({ error: null }));
const selectPendingPayments = mock(async () => ({ data: [] as any[], error: null }));
const selectPaymentByOrder = mock(async (_orderId: string) => ({ data: null as any }));
const upsertWebhookEvent = mock(async (_row: any) => ({ error: null }));
const selectWebhookEvent = mock(async (_provider: string, _key: string) => ({ data: null as any }));
const updateWebhookEvent = mock((_patch: any) => ({ eq: (_c: string, _v: string) => ({ eq: (_c2: string, _v2: string) => Promise.resolve({ error: null }) }) }));
const updatePayment = mock((_patch: any) => {
  const p = Promise.resolve({ error: null });
  return {
    eq: (_c: string, _v: string) => {
      const q: any = { in: (_c2: string, _v2: string[]) => p };
      q.then = p.then.bind(p);
      q.catch = p.catch.bind(p);
      q.finally = p.finally.bind(p);
      return q;
    },
  };
});
const rpcApply = mock(async (_name: string, _args: any) => ({ data: [{ applied: true }], error: null }));
const selectBillingAccount = mock(async () => ({ data: { id: 'ba1', plan: 'free', plan_status: 'active', billing_mode: 'manual', billing_interval: null, current_period_start: null, current_period_end: null, next_billing_at: null, cancel_at_period_end: false, grace_period_ends_at: null, pending_downgrade_plan: null, provider: null, last_payment_at: null, trial_ends_at: null } as any, error: null }));
const selectWorkspace = mock(async () => ({ data: { id: 'ws1', owner_user_id: 'user1', billing_account_id: 'ba1' } as any, error: null }));

function makeAdmin() {
  return {
    from: (table: string) => {
      if (table === 'workspaces') {
        return {
          select: () => ({ eq: () => ({ maybeSingle: () => selectWorkspace() }) }),
        } as any;
      }
      if (table === 'billing_accounts') {
        return {
          select: () => ({ eq: () => ({ maybeSingle: () => selectBillingAccount() }) }),
          update: (_patch: any) => ({ eq: () => Promise.resolve({ error: null }) }),
        } as any;
      }
      if (table === 'billing_payments') {
        return {
          insert: (row: any) => insertPayment(row),
          select: () => ({
            eq: (_col: string, val: string) => ({
              eq: () => ({ maybeSingle: () => selectPaymentByOrder(val), order: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }),
              maybeSingle: () => selectPaymentByOrder(val),
              in: () => ({ order: () => ({ limit: () => selectPendingPayments() }) }),
              order: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }),
            }),
          }),
          update: (patch: any) => updatePayment(patch),
        } as any;
      }
      if (table === 'billing_webhook_events') {
        return {
          select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: () => selectWebhookEvent('midtrans', 'x') }) }) }),
          upsert: (row: any) => upsertWebhookEvent(row),
          update: (patch: any) => updateWebhookEvent(patch),
        } as any;
      }
      return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) } as any;
    },
    rpc: (name: string, args: any) => rpcApply(name, args),
  };
}

mock.module('@postinger/db', () => ({
  createSupabaseAdmin: () => makeAdmin(),
}));

const { billingRoutes } = await import('./billing');

function makeApp() {
  const app = new Hono<any>();
  app.use('*', async (c, next) => {
    c.set('user', { id: 'user1', email: 'owner@example.com' });
    c.set('workspace', { id: 'ws1', role: 'owner', owner_user_id: 'user1', name: 'WS', billingAccountId: 'ba1' });
    c.set('supabaseAdmin', makeAdmin());
    await next();
  });
  app.route('/v1/billing', billingRoutes);
  return app;
}

const ENV = {
  MIDTRANS_SERVER_KEY: 'SB-Mid-server-test',
  MIDTRANS_CLIENT_KEY: 'SB-Mid-client-test',
  MIDTRANS_SIGNATURE_SECRET_KEY: 'signature-secret-test',
  MIDTRANS_IS_PRODUCTION: 'false',
  FRONTEND_APP_URL: 'https://app.postinger.id',
  API_PUBLIC_URL: 'https://api.postinger.id',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role',
};

async function signedPayload(overrides: Record<string, any> = {}) {
  const base = {
    order_id: 'order-1',
    status_code: '200',
    gross_amount: '149000.00',
    transaction_status: 'settlement',
    transaction_id: 'tx-1',
    payment_type: 'qris',
    ...overrides,
  };
  const raw = `${base.order_id}${base.status_code}${base.gross_amount}${ENV.MIDTRANS_SIGNATURE_SECRET_KEY}`;
  const digest = await crypto.subtle.digest('SHA-512', new TextEncoder().encode(raw));
  const signature_key = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
  return { ...base, signature_key };
}

describe('billing routes', () => {
  beforeEach(() => {
    insertPayment.mockReset();
    selectPendingPayments.mockReset();
    selectPaymentByOrder.mockReset();
    upsertWebhookEvent.mockReset();
    selectWebhookEvent.mockReset();
    updateWebhookEvent.mockReset();
    updatePayment.mockReset();
    rpcApply.mockReset();
    selectWorkspace.mockReset();
    selectBillingAccount.mockReset();
    insertPayment.mockImplementation(async () => ({ error: null }));
    selectPendingPayments.mockImplementation(async () => ({ data: [], error: null }));
    upsertWebhookEvent.mockImplementation(async () => ({ error: null }));
    selectWebhookEvent.mockImplementation(async () => ({ data: null }));
    updateWebhookEvent.mockImplementation((_patch: any) => ({ eq: (_c: string, _v: string) => ({ eq: (_c2: string, _v2: string) => Promise.resolve({ error: null }) }) }));
    updatePayment.mockImplementation((_patch: any) => {
      const p = Promise.resolve({ error: null });
      return {
        eq: (_c: string, _v: string) => {
          const q: any = { in: (_c2: string, _v2: string[]) => p };
          q.then = p.then.bind(p);
          q.catch = p.catch.bind(p);
          q.finally = p.finally.bind(p);
          return q;
        },
      };
    });
    rpcApply.mockImplementation(async () => ({ data: [{ applied: true }], error: null }));
    selectWorkspace.mockImplementation(async () => ({ data: { id: 'ws1', owner_user_id: 'user1', billing_account_id: 'ba1' }, error: null }));
    selectBillingAccount.mockImplementation(async () => ({ data: { id: 'ba1', plan: 'free', plan_status: 'active', billing_mode: 'manual', billing_interval: null, current_period_start: null, current_period_end: null, next_billing_at: null, cancel_at_period_end: false, grace_period_ends_at: null, pending_downgrade_plan: null, provider: null, last_payment_at: null, trial_ends_at: null }, error: null }));
  });

  it('rejects webhook with invalid signature', async () => {
    const app = makeApp();
    const res = await app.request('http://localhost/v1/billing/webhook/midtrans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: 'order-1', status_code: '200', gross_amount: '149000.00', signature_key: 'bad' }),
    }, ENV as any);
    expect(res.status).toBe(401);
  });

  it('rejects webhook amount mismatch', async () => {
    const app = makeApp();
    const payload = await signedPayload({ gross_amount: '149000.00' });
    // webhook event not seen before
    selectWebhookEvent.mockImplementation(async () => ({ data: null }));
    selectPaymentByOrder.mockImplementation(async () => ({ data: { id: 'pay1', amount_idr: 299000, billing_interval: 'monthly', status: 'pending', provider_order_id: 'order-1', billing_account_id: 'ba1' } }));

    const res = await app.request('http://localhost/v1/billing/webhook/midtrans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }, ENV as any);
    expect(res.status).toBe(400);
    const body = await res.json() as any;
    expect(body.error).toContain('Amount mismatch');
  });

  it('returns deduped ok for already-processed webhook event', async () => {
    const app = makeApp();
    const payload = await signedPayload();
    selectWebhookEvent.mockImplementation(async () => ({ data: { id: 'evt1', processing_status: 'processed' } }));

    const res = await app.request('http://localhost/v1/billing/webhook/midtrans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }, ENV as any);
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.deduped).toBe(true);
  });

  it('creates checkout with server-authoritative amount (ignores client amount)', async () => {
    const app = makeApp();
    const originalFetch = globalThis.fetch;
    const fetchMock = mock(async () => new Response(JSON.stringify({ token: 'snap-token', redirect_url: 'https://pay.example/redirect' }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    globalThis.fetch = fetchMock as any;
    try {
      const res = await app.request('http://localhost/v1/billing/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: 'plus', billingInterval: 'monthly', billingMode: 'manual', amountIdr: 1 }),
      }, ENV as any);
      expect(res.status).toBe(200);
      const body = await res.json() as any;
      expect(body.ok).toBe(true);
      expect(body.payment.amountIdr).toBe(149000); // server price, not client 1
      expect(body.payment.plan).toBe('plus');
      expect(insertPayment).toHaveBeenCalledTimes(1);
      const inserted = (insertPayment.mock.calls[0] as any[])[0];
      expect(inserted.amount_idr).toBe(149000);
      expect(inserted.plan_id).toBe('plus');
      expect(inserted.billing_interval).toBe('monthly');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('blocks checkout when production payments are disabled', async () => {
    const app = makeApp();
    const originalFetch = globalThis.fetch;
    const fetchMock = mock(async () => new Response('{}', { status: 200 }));
    globalThis.fetch = fetchMock as any;
    try {
      const productionEnv = { ...ENV, MIDTRANS_IS_PRODUCTION: 'true' } as any;
      const res = await app.request('http://localhost/v1/billing/checkout', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: 'plus', billingInterval: 'monthly', billingMode: 'manual' }),
      }, productionEnv);
      expect(res.status).toBe(503);
      expect(insertPayment).not.toHaveBeenCalled();

      selectPaymentByOrder.mockImplementation(async () => ({ data: {
        id: 'pay1', provider_order_id: 'order-1', amount_idr: 149000, billing_interval: 'monthly',
        status: 'pending', billing_account_id: 'ba1', plan_id: 'plus',
      } }));
      const reconcile = await app.request('http://localhost/v1/billing/payments/pay1/reconcile', { method: 'POST' }, productionEnv);
      expect(reconcile.status).toBe(503);

      const webhook = await app.request('http://localhost/v1/billing/webhook/midtrans', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(await signedPayload()),
      }, productionEnv);
      expect(webhook.status).toBe(503);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('blocks changing plans before the current paid period ends', async () => {
    const app = makeApp();
    selectBillingAccount.mockImplementation(async () => ({ data: {
      id: 'ba1', plan: 'pro', plan_status: 'active', current_period_end: new Date(Date.now() + 86_400_000).toISOString(),
    } as any, error: null }));
    const originalFetch = globalThis.fetch;
    const fetchMock = mock(async () => new Response('{}', { status: 200 }));
    globalThis.fetch = fetchMock as any;
    try {
      const res = await app.request('http://localhost/v1/billing/checkout', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: 'plus', billingInterval: 'monthly', billingMode: 'manual' }),
      }, ENV as any);
      expect(res.status).toBe(409);
      expect(insertPayment).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('reuses an existing pending checkout for the same plan and interval', async () => {
    const app = makeApp();
    selectPendingPayments.mockImplementation(async () => ({ data: [{
      id: 'pay-existing', provider: 'midtrans', provider_order_id: 'order-existing',
      plan_id: 'plus', billing_interval: 'monthly', billing_mode: 'manual',
      amount_idr: 149000, currency: 'IDR', status: 'pending',
      snap_token: 'existing-token', checkout_url: 'https://pay.example/existing',
      expires_at: '2026-12-11T00:00:00Z',
    }], error: null }));
    const originalFetch = globalThis.fetch;
    const fetchMock = mock(async () => new Response('{}', { status: 500 }));
    globalThis.fetch = fetchMock as any;
    try {
      const res = await app.request('http://localhost/v1/billing/checkout', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: 'plus', billingInterval: 'monthly', billingMode: 'manual' }),
      }, ENV as any);
      expect(res.status).toBe(200);
      const body = await res.json() as any;
      expect(body.payment.orderId).toBe('order-existing');
      expect(body.payment.redirectUrl).toBe('https://pay.example/existing');
      expect(insertPayment).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('rejects a different checkout while another plan is pending', async () => {
    const app = makeApp();
    selectPendingPayments.mockImplementation(async () => ({ data: [{
      id: 'pay-existing', plan_id: 'pro', billing_interval: 'monthly', status: 'pending',
      provider_order_id: 'order-existing', snap_token: 'token', checkout_url: 'https://pay.example/existing',
      amount_idr: 299000, currency: 'IDR', billing_mode: 'manual', expires_at: null,
    }], error: null }));
    const res = await app.request('http://localhost/v1/billing/checkout', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: 'plus', billingInterval: 'monthly', billingMode: 'manual' }),
    }, ENV as any);
    expect(res.status).toBe(409);
    expect(insertPayment).not.toHaveBeenCalled();
  });

  it('returns the winning checkout after a concurrent insert hits the open-checkout constraint', async () => {
    const app = makeApp();
    const winner = {
      id: 'pay-winner', plan_id: 'plus', billing_interval: 'monthly', status: 'pending',
      provider: 'midtrans', provider_order_id: 'order-winner', snap_token: 'winner-token',
      checkout_url: 'https://pay.example/winner', amount_idr: 149000, currency: 'IDR',
      billing_mode: 'manual', expires_at: '2026-12-11T00:00:00Z',
    };
    selectPendingPayments.mockImplementationOnce(async () => ({ data: [], error: null }));
    selectPendingPayments.mockImplementationOnce(async () => ({ data: [winner], error: null }));
    insertPayment.mockImplementationOnce(async () => ({ error: { code: '23505' } }));

    const res = await app.request('http://localhost/v1/billing/checkout', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: 'plus', billingInterval: 'monthly', billingMode: 'manual' }),
    }, ENV as any);
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.payment.orderId).toBe('order-winner');
    expect(insertPayment).toHaveBeenCalledTimes(1);
  });

  it('rejects automatic billing mode (not enabled)', async () => {
    const app = makeApp();
    const res = await app.request('http://localhost/v1/billing/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: 'pro', billingInterval: 'monthly', billingMode: 'automatic' }),
    }, ENV as any);
    expect(res.status).toBe(400);
    const body = await res.json() as any;
    expect(body.error).toContain('manual');
  });

  it('uses order_id in webhook dedup key to prevent cross-order collisions', async () => {
    const app = makeApp();
    const payload = await signedPayload({ order_id: 'order-A', transaction_id: '', transaction_status: 'pending', status_code: '201' });
    selectWebhookEvent.mockImplementation(async () => ({ data: null }));
    selectPaymentByOrder.mockImplementation(async () => ({ data: null })); // payment not found -> ignored, but upsert happens first

    const res = await app.request('http://localhost/v1/billing/webhook/midtrans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }, ENV as any);
    expect(res.status).toBe(200);
    const upsertArg = (upsertWebhookEvent.mock.calls[0] as any[])[0];
    expect(upsertArg.event_key).toContain('order-A');
    expect(upsertArg.event_key).toBe('order-A:na:pending:201');
  });

  it('reconcile checks provider status and applies success (idempotent RPC result respected)', async () => {
    const app = makeApp();
    selectPaymentByOrder.mockImplementation(async () => ({
      data: { id: 'pay1', provider_order_id: 'order-1', amount_idr: 149000, billing_interval: 'monthly', status: 'pending', billing_account_id: 'ba1', plan_id: 'plus' },
    }));
    rpcApply.mockImplementation(async () => ({ data: [{ applied: false }], error: null })); // no-op
    const originalFetch = globalThis.fetch;
    const fetchMock = mock(async () => new Response(JSON.stringify({
      transaction_id: 'tx-1', order_id: 'order-1', status_code: '200', gross_amount: '149000.00',
      currency: 'IDR', transaction_status: 'settlement', payment_type: 'qris', settlement_time: '2026-12-10T00:00:00Z',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    globalThis.fetch = fetchMock as any;
    try {
      const res = await app.request('http://localhost/v1/billing/payments/pay1/reconcile', { method: 'POST' }, ENV as any);
      expect(res.status).toBe(200);
      const body = await res.json() as any;
      expect(body.ok).toBe(true);
      expect(body.status).toBe('succeeded');
      expect(body.result?.applied).toBe(false); // RPC no-op respected
      expect(body.result?.result?.[0]?.applied).toBe(false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('does not activate when the authoritative provider amount is missing', async () => {
    const app = makeApp();
    selectPaymentByOrder.mockImplementation(async () => ({
      data: { id: 'pay1', provider_order_id: 'order-1', amount_idr: 149000, billing_interval: 'monthly', status: 'pending', billing_account_id: 'ba1', plan_id: 'plus' },
    }));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async () => new Response(JSON.stringify({
      order_id: 'order-1', status_code: '200', transaction_status: 'settlement', currency: 'IDR',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })) as any;
    try {
      const res = await app.request('http://localhost/v1/billing/payments/pay1/reconcile', { method: 'POST' }, ENV as any);
      expect(res.status).toBe(502);
      expect(rpcApply).not.toHaveBeenCalled();
      expect((updatePayment.mock.calls[0] as any[])[0]).not.toHaveProperty('status');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('does not activate when the authoritative provider amount differs by a fraction', async () => {
    const app = makeApp();
    selectPaymentByOrder.mockImplementation(async () => ({
      data: { id: 'pay1', provider_order_id: 'order-1', amount_idr: 149000, billing_interval: 'monthly', status: 'pending', billing_account_id: 'ba1', plan_id: 'plus' },
    }));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async () => new Response(JSON.stringify({
      order_id: 'order-1', status_code: '200', gross_amount: '149000.49', transaction_status: 'settlement', currency: 'IDR',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })) as any;
    try {
      const res = await app.request('http://localhost/v1/billing/payments/pay1/reconcile', { method: 'POST' }, ENV as any);
      expect(res.status).toBe(502);
      expect(rpcApply).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('does not activate when authoritative order or currency does not match', async () => {
    const app = makeApp();
    selectPaymentByOrder.mockImplementation(async () => ({
      data: { id: 'pay1', provider_order_id: 'order-1', amount_idr: 149000, billing_interval: 'monthly', status: 'pending', billing_account_id: 'ba1', plan_id: 'plus' },
    }));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async () => new Response(JSON.stringify({
      order_id: 'other-order', status_code: '200', gross_amount: '149000.00', transaction_status: 'settlement', currency: 'USD',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })) as any;
    try {
      const res = await app.request('http://localhost/v1/billing/payments/pay1/reconcile', { method: 'POST' }, ENV as any);
      expect(res.status).toBe(502);
      expect(rpcApply).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('keeps an unexpired Snap checkout pending when Get Status returns 404', async () => {
    const app = makeApp();
    selectPaymentByOrder.mockImplementation(async () => ({
      data: { id: 'pay1', provider_order_id: 'order-1', amount_idr: 149000, billing_interval: 'monthly', status: 'pending', billing_account_id: 'ba1', plan_id: 'plus', expires_at: new Date(Date.now() + 60_000).toISOString() },
    }));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async () => new Response(JSON.stringify({ status_code: '404', status_message: 'Transaction not found' }), {
      status: 404, headers: { 'Content-Type': 'application/json' },
    })) as any;
    try {
      const res = await app.request('http://localhost/v1/billing/payments/pay1/reconcile', { method: 'POST' }, ENV as any);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: true, status: 'pending' });
      expect(updatePayment).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('expires a Snap checkout after its payment window ends and Get Status returns 404', async () => {
    const app = makeApp();
    selectPaymentByOrder.mockImplementation(async () => ({
      data: { id: 'pay1', provider_order_id: 'order-1', amount_idr: 149000, billing_interval: 'monthly', status: 'pending', billing_account_id: 'ba1', plan_id: 'plus', expires_at: '2000-01-01T00:00:00.000Z' },
    }));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async () => new Response(JSON.stringify({ status_code: '404', status_message: 'Transaction not found' }), {
      status: 404, headers: { 'Content-Type': 'application/json' },
    })) as any;
    try {
      const res = await app.request('http://localhost/v1/billing/payments/pay1/reconcile', { method: 'POST' }, ENV as any);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: true, status: 'expired' });
      expect(updatePayment).toHaveBeenCalledWith(expect.objectContaining({
        status: 'expired',
        failure_reason: 'Waktu pembayaran telah berakhir.',
      }));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('cancel-renewal sets cancel flag for billing owner', async () => {
    const app = makeApp();
    const res = await app.request('http://localhost/v1/billing/cancel-renewal', { method: 'POST' }, ENV as any);
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.ok).toBe(true);
  });

  it('rejects checkout while a paid plan change is already scheduled', async () => {
    const app = makeApp();
    selectBillingAccount.mockImplementation(async () => ({ data: {
      id: 'ba1', plan: 'pro', plan_status: 'active', current_period_end: new Date(Date.now() + 86_400_000).toISOString(),
      scheduled_plan_id: 'plus',
    } as any, error: null }));
    const originalFetch = globalThis.fetch;
    const fetchMock = mock(async () => new Response('{}', { status: 200 }));
    globalThis.fetch = fetchMock as any;
    try {
      const res = await app.request('http://localhost/v1/billing/checkout', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: 'pro', billingInterval: 'monthly', billingMode: 'manual' }),
      }, ENV as any);
      expect(res.status).toBe(409);
      expect(insertPayment).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('returns scheduled plan and period end in the billing summary contract', async () => {
    const app = makeApp();
    selectBillingAccount.mockImplementation(async () => ({ data: {
      id: 'ba1', plan: 'pro', plan_status: 'active', billing_mode: 'manual', billing_interval: 'monthly',
      current_period_start: '2026-12-01T00:00:00.000Z', current_period_end: '2027-01-01T00:00:00.000Z',
      next_billing_at: '2027-01-01T00:00:00.000Z', cancel_at_period_end: false,
      grace_period_ends_at: null, pending_downgrade_plan: 'plus', scheduled_plan_id: 'plus',
      provider: 'midtrans', last_payment_at: '2026-12-01T00:00:00.000Z', trial_ends_at: null,
    }, error: null }));

    const res = await app.request('http://localhost/v1/billing/summary', {}, ENV as any);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ billing: {
      planStatus: 'active', currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      scheduledPlanId: 'plus', scheduledPlanStartsAt: '2027-01-01T00:00:00.000Z',
    } });
  });

  it('activates a verified yearly payment once and deduplicates its repeated webhook', async () => {
    const app = makeApp();
    selectWebhookEvent
      .mockImplementationOnce(async () => ({ data: null }))
      .mockImplementationOnce(async () => ({ data: { id: 'event-1', processing_status: 'processed' } }));
    selectPaymentByOrder.mockImplementation(async () => ({ data: {
      id: 'pay-yearly', provider_order_id: 'order-1', amount_idr: 1_490_000,
      billing_interval: 'yearly', status: 'pending', billing_account_id: 'ba1', plan_id: 'plus',
    } }));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async () => new Response(JSON.stringify({
      transaction_id: 'tx-yearly', order_id: 'order-1', status_code: '200', gross_amount: '1490000.00',
      currency: 'IDR', transaction_status: 'settlement', payment_type: 'qris', settlement_time: '2026-02-28T10:15:00.000Z',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })) as any;
    try {
      const payload = await signedPayload({ gross_amount: '1490000.00' });
      const first = await app.request('http://localhost/v1/billing/webhook/midtrans', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      }, ENV as any);
      const second = await app.request('http://localhost/v1/billing/webhook/midtrans', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      }, ENV as any);

      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      expect(await second.json()).toMatchObject({ ok: true, deduped: true });
      expect(rpcApply).toHaveBeenCalledTimes(1);
      expect(rpcApply).toHaveBeenCalledWith('apply_billing_payment_success', expect.objectContaining({
        p_payment_id: 'pay-yearly',
        p_provider_transaction_id: 'tx-yearly',
        p_period_start: '2026-02-28T10:15:00.000Z',
        p_period_end: '2027-02-28T10:15:00.000Z',
      }));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('records a verified canceled payment without activating a subscription', async () => {
    const app = makeApp();
    selectWebhookEvent.mockImplementation(async () => ({ data: null }));
    selectPaymentByOrder.mockImplementation(async () => ({ data: {
      id: 'pay-canceled', provider_order_id: 'order-1', amount_idr: 149_000,
      billing_interval: 'monthly', status: 'pending', billing_account_id: 'ba1', plan_id: 'plus',
    } }));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async () => new Response(JSON.stringify({
      transaction_id: 'tx-canceled', order_id: 'order-1', status_code: '200', gross_amount: '149000.00',
      currency: 'IDR', transaction_status: 'cancel', status_message: 'Customer canceled checkout',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })) as any;
    try {
      const payload = await signedPayload({ transaction_status: 'cancel' });
      const response = await app.request('http://localhost/v1/billing/webhook/midtrans', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      }, ENV as any);

      expect(response.status).toBe(200);
      expect(updatePayment).toHaveBeenCalledWith(expect.objectContaining({
        status: 'canceled',
        provider_transaction_id: 'tx-canceled',
        failure_reason: 'Customer canceled checkout',
      }));
      expect(rpcApply).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('cancels a pending QRIS payment after provider confirms it is cancelable', async () => {
    const app = makeApp();
    selectPaymentByOrder.mockImplementation(async () => ({ data: {
      id: 'pay-qris', provider_order_id: 'order-qris', amount_idr: 149000, billing_interval: 'monthly',
      status: 'pending', billing_account_id: 'ba1', plan_id: 'plus', billing_mode: 'manual', provider: 'midtrans',
    } }));
    const originalFetch = globalThis.fetch;
    const calls: string[] = [];
    globalThis.fetch = mock(async (url: string, init?: any) => {
      calls.push(`${init?.method || 'GET'} ${url}`);
      if (String(url).endsWith('/status')) {
        return new Response(JSON.stringify({ order_id: 'order-qris', status_code: '201', gross_amount: '149000.00', currency: 'IDR', transaction_status: 'pending', payment_type: 'qris', transaction_id: 'tx-qris' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (String(url).endsWith('/cancel')) {
        return new Response(JSON.stringify({ order_id: 'order-qris', status_code: '200', gross_amount: '149000.00', currency: 'IDR', transaction_status: 'cancel', payment_type: 'qris', transaction_id: 'tx-qris', status_message: 'Success, transaction is canceled' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    }) as any;
    try {
      const res = await app.request('http://localhost/v1/billing/payments/pay-qris/cancel', { method: 'POST' }, ENV as any);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: true, status: 'canceled' });
      expect(calls.some((c) => c.includes('/status'))).toBe(true);
      expect(calls.some((c) => c.includes('/cancel'))).toBe(true);
      expect(updatePayment).toHaveBeenCalledWith(expect.objectContaining({ status: 'canceled' }));
      expect(rpcApply).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('cancels pending GoPay and VA payments (provider confirms pending)', async () => {
    for (const paymentType of ['gopay', 'bank_transfer']) {
      updatePayment.mockClear();
      rpcApply.mockClear();
      const app = makeApp();
      const orderId = `order-${paymentType}`;
      selectPaymentByOrder.mockImplementation(async () => ({ data: {
        id: `pay-${paymentType}`, provider_order_id: orderId, amount_idr: 149000, billing_interval: 'monthly',
        status: 'pending', billing_account_id: 'ba1', plan_id: 'plus', billing_mode: 'manual', provider: 'midtrans',
      } }));
      const originalFetch = globalThis.fetch;
      globalThis.fetch = mock(async (url: string) => {
        if (String(url).endsWith('/status')) {
          return new Response(JSON.stringify({ order_id: orderId, status_code: '201', gross_amount: '149000.00', currency: 'IDR', transaction_status: 'pending', payment_type: paymentType, transaction_id: `tx-${paymentType}` }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (String(url).endsWith('/cancel')) {
          return new Response(JSON.stringify({ order_id: orderId, status_code: '200', gross_amount: '149000.00', currency: 'IDR', transaction_status: 'cancel', payment_type: paymentType, transaction_id: `tx-${paymentType}`, status_message: 'Success, transaction is canceled' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response('{}', { status: 404 });
      }) as any;
      try {
        const res = await app.request(`http://localhost/v1/billing/payments/pay-${paymentType}/cancel`, { method: 'POST' }, ENV as any);
        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({ ok: true, status: 'canceled' });
        expect(rpcApply).not.toHaveBeenCalled();
      } finally {
        globalThis.fetch = originalFetch;
      }
    }
  });

  it('rejects cancellation of an already settled transaction and syncs local state', async () => {
    const app = makeApp();
    selectPaymentByOrder.mockImplementation(async () => ({ data: {
      id: 'pay-settled', provider_order_id: 'order-settled', amount_idr: 149000, billing_interval: 'monthly',
      status: 'pending', billing_account_id: 'ba1', plan_id: 'plus', billing_mode: 'manual', provider: 'midtrans',
    } }));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async (url: string) => {
      if (String(url).endsWith('/status')) {
        return new Response(JSON.stringify({ order_id: 'order-settled', status_code: '200', gross_amount: '149000.00', currency: 'IDR', transaction_status: 'settlement', payment_type: 'qris', transaction_id: 'tx-settled', settlement_time: '2026-12-10T00:00:00Z' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (String(url).endsWith('/cancel')) {
        throw new Error('cancel must not be called for settled payment');
      }
      return new Response('{}', { status: 404 });
    }) as any;
    try {
      const res = await app.request('http://localhost/v1/billing/payments/pay-settled/cancel', { method: 'POST' }, ENV as any);
      expect(res.status).toBe(409);
      expect(rpcApply).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('rejects unauthorized cancellation (non-owner)', async () => {
    const app = new Hono<any>();
    app.use('*', async (c, next) => {
      c.set('user', { id: 'user2', email: 'member@example.com' });
      c.set('workspace', { id: 'ws1', role: 'member', owner_user_id: 'user1', name: 'WS', billingAccountId: 'ba1' });
      c.set('supabaseAdmin', makeAdmin());
      await next();
    });
    app.route('/v1/billing', billingRoutes);
    const res = await app.request('http://localhost/v1/billing/payments/pay-1/cancel', { method: 'POST' }, ENV as any);
    expect(res.status).toBe(403);
  });

  it('handles concurrent cancellation and settlement: cancel fails then status shows settlement', async () => {
    const app = makeApp();
    selectPaymentByOrder.mockImplementation(async () => ({ data: {
      id: 'pay-race', provider_order_id: 'order-race', amount_idr: 149000, billing_interval: 'monthly',
      status: 'pending', billing_account_id: 'ba1', plan_id: 'plus', billing_mode: 'manual', provider: 'midtrans',
    } }));
    const originalFetch = globalThis.fetch;
    let statusCalls = 0;
    globalThis.fetch = mock(async (url: string) => {
      if (String(url).endsWith('/status')) {
        statusCalls++;
        // First status check: pending (cancelable). Recheck after cancel failure: settled.
        const txStatus = statusCalls === 1 ? 'pending' : 'settlement';
        return new Response(JSON.stringify({ order_id: 'order-race', status_code: '200', gross_amount: '149000.00', currency: 'IDR', transaction_status: txStatus, payment_type: 'qris', transaction_id: 'tx-race', settlement_time: txStatus === 'settlement' ? '2026-12-10T00:00:00Z' : undefined }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (String(url).endsWith('/cancel')) {
        return new Response(JSON.stringify({ status_code: '412', status_message: 'Merchant cannot modify the status of the transaction' }), { status: 412, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    }) as any;
    try {
      const res = await app.request('http://localhost/v1/billing/payments/pay-race/cancel', { method: 'POST' }, ENV as any);
      expect(res.status).toBe(409);
      const body = await res.json() as any;
      expect(String(body.error || '')).toMatch(/berhasil|tidak dapat dibatalkan/i);
      expect(rpcApply).toHaveBeenCalledTimes(1); // synced settlement
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('duplicate cancellation requests are idempotent', async () => {
    const app = makeApp();
    selectPaymentByOrder.mockImplementation(async () => ({ data: {
      id: 'pay-dup', provider_order_id: 'order-dup', amount_idr: 149000, billing_interval: 'monthly',
      status: 'canceled', billing_account_id: 'ba1', plan_id: 'plus', billing_mode: 'manual', provider: 'midtrans',
    } }));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async () => { throw new Error('should not call provider'); }) as any;
    try {
      const res = await app.request('http://localhost/v1/billing/payments/pay-dup/cancel', { method: 'POST' }, ENV as any);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: true, status: 'canceled' });
      expect(rpcApply).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('returns actionable error on provider timeout during cancel and does not mark canceled', async () => {
    const app = makeApp();
    selectPaymentByOrder.mockImplementation(async () => ({ data: {
      id: 'pay-timeout', provider_order_id: 'order-timeout', amount_idr: 149000, billing_interval: 'monthly',
      status: 'pending', billing_account_id: 'ba1', plan_id: 'plus', billing_mode: 'manual', provider: 'midtrans',
    } }));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async (url: string) => {
      if (String(url).endsWith('/status')) {
        return new Response(JSON.stringify({ order_id: 'order-timeout', status_code: '201', gross_amount: '149000.00', currency: 'IDR', transaction_status: 'pending', payment_type: 'gopay', transaction_id: 'tx-timeout' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (String(url).endsWith('/cancel')) {
        throw Object.assign(new Error('timeout'), { name: 'AbortError' });
      }
      return new Response('{}', { status: 404 });
    }) as any;
    try {
      const res = await app.request('http://localhost/v1/billing/payments/pay-timeout/cancel', { method: 'POST' }, ENV as any);
      expect(res.status).toBe(502);
      expect(updatePayment).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'canceled' }));
      expect(rpcApply).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('change-method cancels old pending payment then creates a new checkout with same plan details', async () => {
    const app = makeApp();
    selectPaymentByOrder.mockImplementation(async () => ({ data: {
      id: 'pay-old', provider_order_id: 'order-old', amount_idr: 149000, billing_interval: 'monthly',
      status: 'pending', billing_account_id: 'ba1', plan_id: 'plus', billing_mode: 'manual', provider: 'midtrans',
    } }));
    selectPendingPayments.mockImplementation(async () => ({ data: [], error: null }));
    insertPayment.mockImplementation(async () => ({ error: null }));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async (url: string, init?: any) => {
      if (String(url).endsWith('/status')) {
        return new Response(JSON.stringify({ order_id: 'order-old', status_code: '201', gross_amount: '149000.00', currency: 'IDR', transaction_status: 'pending', payment_type: 'qris', transaction_id: 'tx-old' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (String(url).endsWith('/cancel')) {
        return new Response(JSON.stringify({ order_id: 'order-old', status_code: '200', gross_amount: '149000.00', currency: 'IDR', transaction_status: 'cancel', payment_type: 'qris', transaction_id: 'tx-old', status_message: 'Success, transaction is canceled' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (String(url).includes('/snap/v1/transactions')) {
        return new Response(JSON.stringify({ token: 'snap-new', redirect_url: 'https://pay.example/new' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    }) as any;
    try {
      const res = await app.request('http://localhost/v1/billing/payments/pay-old/change-method', { method: 'POST' }, ENV as any);
      expect(res.status).toBe(200);
      const body = await res.json() as any;
      expect(body.ok).toBe(true);
      expect(body.previousStatus).toBe('canceled');
      expect(body.payment.plan).toBe('plus');
      expect(body.payment.billingInterval).toBe('monthly');
      expect(body.payment.billingMode).toBe('manual');
      expect(body.payment.amountIdr).toBe(149000);
      expect(body.payment.redirectUrl).toBe('https://pay.example/new');
      // old canceled
      expect(updatePayment).toHaveBeenCalledWith(expect.objectContaining({ status: 'canceled' }));
      // new checkout inserted
      expect(insertPayment).toHaveBeenCalled();
      const inserted = (insertPayment.mock.calls[insertPayment.mock.calls.length - 1] as any[])[0];
      expect(inserted.plan_id).toBe('plus');
      expect(inserted.billing_interval).toBe('monthly');
      expect(inserted.billing_mode).toBe('manual');
      expect(inserted.amount_idr).toBe(149000);
      expect(inserted.status).toBe('pending');
      expect(rpcApply).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('change-method fails gracefully when checkout creation fails after successful cancellation', async () => {
    const app = makeApp();
    selectPaymentByOrder.mockImplementation(async () => ({ data: {
      id: 'pay-old2', provider_order_id: 'order-old2', amount_idr: 149000, billing_interval: 'monthly',
      status: 'pending', billing_account_id: 'ba1', plan_id: 'plus', billing_mode: 'manual', provider: 'midtrans',
    } }));
    selectPendingPayments.mockImplementation(async () => ({ data: [], error: null }));
    insertPayment.mockImplementation(async () => ({ error: null }));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async (url: string) => {
      if (String(url).endsWith('/status')) {
        return new Response(JSON.stringify({ order_id: 'order-old2', status_code: '201', gross_amount: '149000.00', currency: 'IDR', transaction_status: 'pending', payment_type: 'gopay', transaction_id: 'tx-old2' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (String(url).endsWith('/cancel')) {
        return new Response(JSON.stringify({ order_id: 'order-old2', status_code: '200', gross_amount: '149000.00', currency: 'IDR', transaction_status: 'cancel', payment_type: 'gopay', transaction_id: 'tx-old2', status_message: 'Success, transaction is canceled' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (String(url).includes('/snap/v1/transactions')) {
        return new Response(JSON.stringify({ error_messages: ['gateway down'] }), { status: 500, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    }) as any;
    try {
      const res = await app.request('http://localhost/v1/billing/payments/pay-old2/change-method', { method: 'POST' }, ENV as any);
      expect(res.status).toBe(502);
      // old was canceled
      expect(updatePayment).toHaveBeenCalledWith(expect.objectContaining({ status: 'canceled' }));
      // no activation
      expect(rpcApply).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('change-method rejects when payment is already settled', async () => {
    const app = makeApp();
    selectPaymentByOrder.mockImplementation(async () => ({ data: {
      id: 'pay-settled2', provider_order_id: 'order-settled2', amount_idr: 149000, billing_interval: 'monthly',
      status: 'succeeded', billing_account_id: 'ba1', plan_id: 'plus', billing_mode: 'manual', provider: 'midtrans',
    } }));
    const res = await app.request('http://localhost/v1/billing/payments/pay-settled2/change-method', { method: 'POST' }, ENV as any);
    expect(res.status).toBe(409);
    expect(rpcApply).not.toHaveBeenCalled();
  });

  it('cancel endpoint is idempotent when provider already canceled the transaction', async () => {
    const app = makeApp();
    selectPaymentByOrder.mockImplementation(async () => ({ data: {
      id: 'pay-already', provider_order_id: 'order-already', amount_idr: 149000, billing_interval: 'monthly',
      status: 'pending', billing_account_id: 'ba1', plan_id: 'plus', billing_mode: 'manual', provider: 'midtrans',
    } }));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async (url: string) => {
      if (String(url).endsWith('/status')) {
        return new Response(JSON.stringify({ order_id: 'order-already', status_code: '200', gross_amount: '149000.00', currency: 'IDR', transaction_status: 'cancel', payment_type: 'bank_transfer', transaction_id: 'tx-already' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    }) as any;
    try {
      const res = await app.request('http://localhost/v1/billing/payments/pay-already/cancel', { method: 'POST' }, ENV as any);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: true, status: 'canceled' });
      expect(rpcApply).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('cancel marks local payment canceled when provider has no transaction (Snap not completed)', async () => {
    const app = makeApp();
    selectPaymentByOrder.mockImplementation(async () => ({ data: {
      id: 'pay-notx', provider_order_id: 'order-notx', amount_idr: 149000, billing_interval: 'monthly',
      status: 'pending', billing_account_id: 'ba1', plan_id: 'plus', billing_mode: 'manual', provider: 'midtrans',
    } }));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async (url: string) => {
      if (String(url).endsWith('/status')) {
        return new Response(JSON.stringify({ status_code: '404', status_message: "Transaction doesn't exist." }), { status: 404, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    }) as any;
    try {
      const res = await app.request('http://localhost/v1/billing/payments/pay-notx/cancel', { method: 'POST' }, ENV as any);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: true, status: 'canceled' });
      expect(updatePayment).toHaveBeenCalledWith(expect.objectContaining({ status: 'canceled' }));
      expect(rpcApply).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
