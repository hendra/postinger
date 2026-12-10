import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@postinger/db';
import { applyDueBillingPlanChanges, reconcilePendingBillingPayments } from './billing-reconcile';

const mockFrom = mock();
const mockRpc = mock(async () => ({ data: [{ applied: true }, { applied: true }], error: null }));
const updates: Record<string, unknown>[] = [];

function makeBuilder(result: { data?: unknown; error?: unknown }) {
  const builder: any = {};
  for (const method of ['select', 'insert', 'upsert', 'delete', 'eq', 'lt', 'in', 'order', 'limit']) {
    builder[method] = mock(() => builder);
  }
  builder.update = mock((patch: Record<string, unknown>) => {
    updates.push(patch);
    return builder;
  });
  builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve);
  return builder;
}

describe('reconcilePendingBillingPayments', () => {
  beforeEach(() => {
    mockFrom.mockReset();
    mockRpc.mockReset();
    mockRpc.mockImplementation(async () => ({ data: [{ applied: true }, { applied: true }], error: null }));
    updates.length = 0;
    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation((() => ({ from: mockFrom, rpc: mockRpc })) as any);
  });

  afterEach(() => {
    mock.restore();
  });

  it('applies due plan changes using the bounded database RPC', async () => {
    const stats = await applyDueBillingPlanChanges({
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role',
    } as any);

    expect(mockRpc).toHaveBeenCalledWith('apply_due_billing_plan_changes', { p_limit: 100 });
    expect(stats).toEqual({ applied: 2 });
  });

  it('does not process production payments while production activation is disabled', async () => {
    const stats = await reconcilePendingBillingPayments({
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role',
      MIDTRANS_SERVER_KEY: 'mid-server-live',
      MIDTRANS_CLIENT_KEY: 'mid-client-live',
      MIDTRANS_SIGNATURE_SECRET_KEY: 'signature-secret-live',
      MIDTRANS_IS_PRODUCTION: 'true',
    } as any);

    expect(stats).toEqual({ checked: 0, updated: 0, failed: 0 });
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('advances updated_at when Midtrans confirms a payment is still pending', async () => {
    mockFrom.mockImplementation(() => makeBuilder({ data: [{
      id: 'payment-1', provider_order_id: 'order-1', amount_idr: 149000,
      billing_interval: 'monthly', status: 'pending', billing_account_id: 'ba-1',
      created_at: '2020-01-01T00:00:00.000Z', expires_at: new Date(Date.now() + 60_000).toISOString(),
    }], error: null }));

    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async () => new Response(JSON.stringify({
      order_id: 'order-1', status_code: '200', gross_amount: '149000.00', currency: 'IDR', transaction_status: 'pending',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })) as any;
    try {
      const stats = await reconcilePendingBillingPayments({
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'service-role',
        MIDTRANS_SERVER_KEY: 'SB-Mid-server-test',
        MIDTRANS_CLIENT_KEY: 'SB-Mid-client-test',
        MIDTRANS_SIGNATURE_SECRET_KEY: 'signature-secret-test',
      } as any);

      expect(stats).toEqual({ checked: 1, updated: 1, failed: 0 });
      expect(updates).toContainEqual(expect.objectContaining({ updated_at: expect.any(String) }));
      expect(updates[0]).not.toHaveProperty('status');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('keeps an unexpired Snap checkout pending when Get Status returns 404', async () => {
    mockFrom.mockImplementation(() => makeBuilder({ data: [{
      id: 'payment-1', provider_order_id: 'order-1', amount_idr: 149000,
      billing_interval: 'monthly', status: 'pending', billing_account_id: 'ba-1',
      created_at: '2020-01-01T00:00:00.000Z',
      expires_at: new Date(Date.now() + 60_000).toISOString(),
    }], error: null }));

    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async () => new Response(JSON.stringify({ status_code: '404', status_message: 'Transaction not found' }), {
      status: 404, headers: { 'Content-Type': 'application/json' },
    })) as any;
    try {
      const stats = await reconcilePendingBillingPayments({
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'service-role',
        MIDTRANS_SERVER_KEY: 'SB-Mid-server-test',
        MIDTRANS_CLIENT_KEY: 'SB-Mid-client-test',
        MIDTRANS_SIGNATURE_SECRET_KEY: 'signature-secret-test',
      } as any);

      expect(stats).toEqual({ checked: 1, updated: 1, failed: 0 });
      expect(updates).toContainEqual(expect.objectContaining({ updated_at: expect.any(String) }));
      expect(updates[0]).not.toHaveProperty('status');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('expires an open checkout once its payment window has ended and Get Status returns 404', async () => {
    mockFrom.mockImplementation(() => makeBuilder({ data: [{
      id: 'payment-1', provider_order_id: 'order-1', amount_idr: 149000,
      billing_interval: 'monthly', status: 'pending', billing_account_id: 'ba-1',
      created_at: '2020-01-01T00:00:00.000Z', expires_at: '2000-01-01T00:00:00.000Z',
    }], error: null }));

    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async () => new Response(JSON.stringify({ status_code: '404', status_message: 'Transaction not found' }), {
      status: 404, headers: { 'Content-Type': 'application/json' },
    })) as any;
    try {
      const stats = await reconcilePendingBillingPayments({
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'service-role',
        MIDTRANS_SERVER_KEY: 'SB-Mid-server-test',
        MIDTRANS_CLIENT_KEY: 'SB-Mid-client-test',
        MIDTRANS_SIGNATURE_SECRET_KEY: 'signature-secret-test',
      } as any);

      expect(stats).toEqual({ checked: 1, updated: 1, failed: 0 });
      expect(updates).toContainEqual(expect.objectContaining({
        status: 'expired',
        failure_reason: 'Waktu pembayaran telah berakhir.',
      }));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('does not activate when the authoritative provider amount is missing', async () => {
    mockFrom.mockImplementation(() => makeBuilder({ data: [{
      id: 'payment-1', provider_order_id: 'order-1', amount_idr: 149000,
      billing_interval: 'monthly', status: 'pending', billing_account_id: 'ba-1',
      created_at: '2020-01-01T00:00:00.000Z', expires_at: new Date(Date.now() + 60_000).toISOString(),
    }], error: null }));

    const originalFetch = globalThis.fetch;
    globalThis.fetch = mock(async () => new Response(JSON.stringify({
      order_id: 'order-1', status_code: '200', transaction_status: 'settlement', currency: 'IDR',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })) as any;
    try {
      const stats = await reconcilePendingBillingPayments({
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'service-role',
        MIDTRANS_SERVER_KEY: 'SB-Mid-server-test',
        MIDTRANS_CLIENT_KEY: 'SB-Mid-client-test',
        MIDTRANS_SIGNATURE_SECRET_KEY: 'signature-secret-test',
      } as any);

      expect(stats).toEqual({ checked: 1, updated: 0, failed: 1 });
      expect(updates).toContainEqual(expect.objectContaining({
        raw_provider_response: expect.any(Object),
      }));
      expect(updates[0]).not.toHaveProperty('status');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
