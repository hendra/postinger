import { Hono } from 'hono';
import { z } from 'zod';
import { createSupabaseAdmin } from '@postinger/db';
import { authMiddleware } from '../middleware/auth';
import { workspaceMiddleware } from '../lib/workspace';
import { isBillingPaymentExpired, isValidMidtransGrossAmount, matchesMidtransPayment } from '../lib/billing-payment';
import { getPlanDefinition, normalizePlanId } from '@postinger/shared';
import {
  cancelMidtransTransaction,
  createMidtransSnapTransaction,
  getMidtransTransactionStatus,
  isMidtransCancelableStatus,
  isMidtransSuccess,
  normalizeMidtransStatus,
  resolveMidtransConfig,
  verifyMidtransNotificationSignature,
} from '../lib/midtrans';
import type { AppEnv } from '../types';

export const billingRoutes = new Hono<AppEnv>();

const CheckoutSchema = z.object({
  plan: z.enum(['plus', 'pro']),
  billingInterval: z.enum(['monthly', 'yearly']),
  billingMode: z.enum(['manual', 'automatic']).default('manual'),
});

function jsonError(c: any, status: number, message: string, extra?: Record<string, unknown>) {
  return c.json({ error: message, ...(extra ?? {}) }, status);
}

function getAppBaseUrl(c: any): string {
  const env = c.env as any;
  return (env.FRONTEND_APP_URL || 'https://app.postinger.id').replace(/\/$/, '');
}

function getApiBaseUrl(c: any): string {
  const env = c.env as any;
  return (env.API_PUBLIC_URL || new URL(c.req.url).origin).replace(/\/$/, '');
}

function computePeriodEnd(start: Date, interval: 'monthly' | 'yearly'): Date {
  const d = new Date(start.getTime());
  if (interval === 'yearly') {
    d.setUTCFullYear(d.getUTCFullYear() + 1);
  } else {
    const day = d.getUTCDate();
    d.setUTCMonth(d.getUTCMonth() + 1);
    // handle month rollover (e.g. Jan 31 -> Feb)
    if (d.getUTCDate() < day) {
      d.setUTCDate(0); // last day of previous month
    }
  }
  return d;
}

async function requireBillingAdmin(c: any) {
  const user = c.get('user');
  const workspace = c.get('workspace');
  if (!user) return { ok: false as const, res: jsonError(c, 401, 'Unauthorized') };
  if (!workspace) return { ok: false as const, res: jsonError(c, 403, 'Workspace tidak ditemukan.') };
  if (!['owner', 'admin'].includes(workspace.role)) {
    return { ok: false as const, res: jsonError(c, 403, 'Hanya owner/admin workspace yang dapat mengelola billing.') };
  }
  const admin = c.get('supabaseAdmin');
  const { data: ws } = await admin.from('workspaces').select('id, owner_user_id, billing_account_id').eq('id', workspace.id).maybeSingle();
  if (!ws?.billing_account_id) return { ok: false as const, res: jsonError(c, 404, 'Billing account tidak ditemukan.') };
  // Only billing account owner can manage billing (safest default)
  if (ws.owner_user_id !== user.id) {
    return { ok: false as const, res: jsonError(c, 403, 'Hanya pemilik billing account yang dapat melakukan pembayaran langganan.') };
  }
  return { ok: true as const, workspace, user, admin, billingAccountId: ws.billing_account_id as string, workspaceRow: ws };
}

async function respondWithOpenCheckout(
  c: any,
  admin: any,
  billingAccountId: string,
  plan: 'plus' | 'pro',
  billingInterval: 'monthly' | 'yearly',
  config: ReturnType<typeof resolveMidtransConfig>
): Promise<Response | null> {
  const { data, error } = await admin.from('billing_payments')
    .select('id, provider, provider_order_id, plan_id, billing_interval, billing_mode, amount_idr, currency, status, snap_token, checkout_url, expires_at')
    .eq('billing_account_id', billingAccountId)
    .in('status', ['pending', 'processing'])
    .order('created_at', { ascending: false })
    .limit(1);
  if (error) return jsonError(c, 500, 'Gagal memeriksa transaksi pembayaran yang masih terbuka.');

  const payment = data?.[0];
  if (!payment) return null;
  if (payment.plan_id !== plan || payment.billing_interval !== billingInterval) {
    return jsonError(c, 409, 'Selesaikan atau periksa pembayaran yang masih tertunda sebelum memilih paket lain.');
  }
  if (!payment.snap_token || !payment.checkout_url) {
    return jsonError(c, 409, 'Transaksi pembayaran sedang dibuat. Coba lagi beberapa saat.');
  }

  return c.json({
    ok: true,
    payment: {
      provider: payment.provider,
      orderId: payment.provider_order_id,
      plan: payment.plan_id,
      billingInterval: payment.billing_interval,
      billingMode: payment.billing_mode,
      amountIdr: payment.amount_idr,
      currency: payment.currency,
      status: payment.status,
      snapToken: payment.snap_token,
      redirectUrl: payment.checkout_url,
      clientKey: (c.env as any).MIDTRANS_CLIENT_KEY || undefined,
      isProduction: config.isProduction,
      expiresAt: payment.expires_at,
    },
  });
}

async function createCheckoutPayment(
  c: any,
  auth: { workspace: any; user: any; admin: any; billingAccountId: string },
  input: { plan: 'plus' | 'pro'; billingInterval: 'monthly' | 'yearly'; billingMode: 'manual' | 'automatic' },
  config: ReturnType<typeof resolveMidtransConfig>
): Promise<{ ok: true; payment: any } | { error: Response }> {
  const { plan, billingInterval, billingMode } = input;
  if (billingMode === 'automatic') {
    return { error: jsonError(c, 400, 'Perpanjangan otomatis belum tersedia di sandbox ini. Gunakan perpanjangan manual.') };
  }

  const planDef = getPlanDefinition(plan);
  const amount = billingInterval === 'yearly' ? planDef.priceIdrYearly : planDef.priceIdrMonthly;
  if (!Number.isFinite(amount) || amount <= 0) return { error: jsonError(c, 400, 'Harga paket tidak valid.') };

  const { data: billingAccount, error: billingAccountError } = await auth.admin
    .from('billing_accounts')
    .select('plan, plan_status, current_period_end, scheduled_plan_id')
    .eq('id', auth.billingAccountId)
    .maybeSingle();
  if (billingAccountError || !billingAccount) return { error: jsonError(c, 500, 'Gagal memeriksa periode paket aktif.') };
  if (billingAccount.scheduled_plan_id) {
    return { error: jsonError(c, 409, 'Perubahan paket sudah dijadwalkan. Tunggu hingga perubahan tersebut berlaku sebelum membuat transaksi baru.') };
  }
  const activePeriodEnd = billingAccount.current_period_end ? Date.parse(billingAccount.current_period_end) : Number.NaN;
  const hasActivePaidPeriod = Number.isFinite(activePeriodEnd)
    && activePeriodEnd > Date.now()
    && ['plus', 'pro'].includes(billingAccount.plan)
    && ['active', 'trialing'].includes(billingAccount.plan_status);
  if (hasActivePaidPeriod && plan !== billingAccount.plan) {
    return { error: jsonError(c, 409, 'Perubahan paket tersedia setelah periode aktif berakhir. Perpanjang paket yang sama atau coba lagi setelah periode berakhir.') };
  }

  const openCheckout = await respondWithOpenCheckout(c, auth.admin, auth.billingAccountId, plan, billingInterval, config);
  if (openCheckout) return { error: openCheckout };

  const now = new Date();
  const orderId = `pst_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
  const idempotencyKey = `checkout:${auth.billingAccountId}:${plan}:${billingInterval}:${billingMode}:${crypto.randomUUID()}`;
  const expiresMinutes = 24 * 60;
  const appBase = getAppBaseUrl(c);
  const finishUrl = `${appBase}/settings?payment=finish&order_id=${encodeURIComponent(orderId)}#paket-tagihan`;

  const { error: insertError } = await auth.admin.from('billing_payments').insert({
    billing_account_id: auth.billingAccountId,
    workspace_id: auth.workspace.id,
    created_by_user_id: auth.user.id,
    provider: 'midtrans',
    provider_order_id: orderId,
    idempotency_key: idempotencyKey,
    plan_id: plan,
    billing_interval: billingInterval,
    billing_mode: billingMode,
    amount_idr: amount,
    currency: 'IDR',
    status: 'pending',
    expires_at: new Date(now.getTime() + expiresMinutes * 60_000).toISOString(),
    metadata: { created_from: 'app_settings' },
  });

  if (insertError) {
    if (insertError.code === '23505') {
      const racedCheckout = await respondWithOpenCheckout(c, auth.admin, auth.billingAccountId, plan, billingInterval, config);
      if (racedCheckout) return { error: racedCheckout };
    }
    console.error('billing_payments.insert failed', insertError);
    return { error: jsonError(c, 500, 'Gagal memulai transaksi pembayaran.') };
  }

  let snap;
  try {
    snap = await createMidtransSnapTransaction(config, {
      transaction_details: { order_id: orderId, gross_amount: amount },
      item_details: [{ id: `${plan}_${billingInterval}`, price: amount, quantity: 1, name: `Postinger ${planDef.name} (${billingInterval === 'yearly' ? 'Tahunan' : 'Bulanan'})` }],
      customer_details: { email: auth.user.email, first_name: auth.user.email?.split('@')[0] || 'Postinger User' },
      callbacks: { finish: finishUrl },
      expiry: { unit: 'minute', duration: expiresMinutes },
    });
  } catch (err: any) {
    console.error('midtrans.createSnapTransaction failed', err);
    if (Number(err?.status) >= 400 && Number(err?.status) < 500) {
      await auth.admin.from('billing_payments').update({
        status: 'failed',
        failure_reason: 'provider_rejected_checkout',
        updated_at: new Date().toISOString(),
      }).eq('provider_order_id', orderId);
    }
    return { error: jsonError(c, 502, 'Gagal membuat transaksi pembayaran. Silakan coba lagi.') };
  }

  const { error: updateError } = await auth.admin.from('billing_payments').update({
    checkout_url: snap.redirect_url,
    snap_token: snap.token,
    snap_redirect_url: snap.redirect_url,
    expires_at: new Date(now.getTime() + expiresMinutes * 60_000).toISOString(),
    raw_provider_response: snap as any,
    updated_at: new Date().toISOString(),
  }).eq('provider_order_id', orderId);

  if (updateError) {
    console.error('billing_payments.checkout update failed', updateError);
    return { error: jsonError(c, 500, 'Gagal menyimpan transaksi pembayaran.') };
  }

  return {
    ok: true,
    payment: {
      provider: 'midtrans',
      orderId,
      plan,
      billingInterval,
      billingMode,
      amountIdr: amount,
      currency: 'IDR',
      status: 'pending',
      snapToken: snap.token,
      redirectUrl: snap.redirect_url,
      clientKey: (c.env as any).MIDTRANS_CLIENT_KEY || undefined,
      isProduction: config.isProduction,
      expiresAt: new Date(now.getTime() + expiresMinutes * 60_000).toISOString(),
    },
  };
}

billingRoutes.use('/checkout', authMiddleware, workspaceMiddleware);
billingRoutes.use('/payments', authMiddleware, workspaceMiddleware);
billingRoutes.use('/payments/*', authMiddleware, workspaceMiddleware);
billingRoutes.use('/summary', authMiddleware, workspaceMiddleware);
billingRoutes.use('/cancel-renewal', authMiddleware, workspaceMiddleware);

billingRoutes.get('/summary', async (c) => {
  const auth = await requireBillingAdmin(c);
  if (!auth.ok) return auth.res;
  const { data, error } = await auth.admin
    .from('billing_accounts')
    .select('id, plan, plan_status, billing_mode, billing_interval, current_period_start, current_period_end, next_billing_at, cancel_at_period_end, grace_period_ends_at, pending_downgrade_plan, scheduled_plan_id, provider, last_payment_at, trial_ends_at')
    .eq('id', auth.billingAccountId)
    .maybeSingle();
  if (error || !data) return jsonError(c, 500, 'Gagal memuat ringkasan billing.');
  return c.json({ billing: {
    id: data.id,
    plan: data.plan,
    planStatus: data.plan_status,
    billingMode: data.billing_mode,
    billingInterval: data.billing_interval,
    currentPeriodStart: data.current_period_start,
    currentPeriodEnd: data.current_period_end,
    nextBillingAt: data.next_billing_at,
    cancelAtPeriodEnd: data.cancel_at_period_end,
    gracePeriodEndsAt: data.grace_period_ends_at,
    pendingDowngradePlan: data.pending_downgrade_plan,
    scheduledPlanId: data.scheduled_plan_id,
    scheduledPlanStartsAt: data.scheduled_plan_id ? data.current_period_end : null,
    provider: data.provider,
    lastPaymentAt: data.last_payment_at,
    trialEndsAt: data.trial_ends_at,
  } });
});

billingRoutes.post('/checkout', async (c) => {
  const auth = await requireBillingAdmin(c);
  if (!auth.ok) return auth.res;
  const body = await c.req.json().catch(() => null);
  const parsed = CheckoutSchema.safeParse(body);
  if (!parsed.success) return jsonError(c, 400, 'Input tidak valid.');

  let config: ReturnType<typeof resolveMidtransConfig>;
  try {
    config = resolveMidtransConfig(c.env as any);
  } catch (err: any) {
    return jsonError(c, 503, err?.message || 'Konfigurasi payment gateway belum lengkap.');
  }
  if (config.isProduction) {
    return jsonError(c, 503, 'Pembayaran produksi belum diaktifkan.');
  }

  const result = await createCheckoutPayment(c, auth, parsed.data, config);
  if ('error' in result) return result.error;
  return c.json({ ok: true, payment: result.payment });
});

billingRoutes.get('/payments', async (c) => {
  const auth = await requireBillingAdmin(c);
  if (!auth.ok) return auth.res;
  const { data, error } = await auth.admin
    .from('billing_payments')
    .select('id, provider, provider_order_id, provider_transaction_id, plan_id, billing_interval, billing_mode, amount_idr, currency, status, checkout_url, paid_at, expires_at, created_at, period_start, period_end')
    .eq('billing_account_id', auth.billingAccountId)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) return jsonError(c, 500, 'Gagal memuat riwayat pembayaran.');
  return c.json({ payments: data ?? [] });
});

billingRoutes.get('/payments/:id', async (c) => {
  const auth = await requireBillingAdmin(c);
  if (!auth.ok) return auth.res;
  const id = c.req.param('id');
  const { data, error } = await auth.admin
    .from('billing_payments')
    .select('id, provider, provider_order_id, provider_transaction_id, provider_payment_type, plan_id, billing_interval, billing_mode, amount_idr, currency, status, checkout_url, paid_at, expires_at, created_at, period_start, period_end, failure_reason')
    .eq('billing_account_id', auth.billingAccountId)
    .eq('id', id)
    .maybeSingle();
  if (error) return jsonError(c, 500, 'Gagal memuat pembayaran.');
  if (!data) return jsonError(c, 404, 'Pembayaran tidak ditemukan.');
  return c.json({ payment: data });
});

async function applyVerifiedMidtransStatus(admin: any, payment: any, statusRes: any) {
  const normalized = normalizeMidtransStatus(statusRes);
  if (normalized === 'succeeded') {
    const paidAt = statusRes.settlement_time || statusRes.transaction_time || new Date().toISOString();
    const paidDate = new Date(paidAt);
    const start = paidDate;
    const end = computePeriodEnd(start, payment.billing_interval);
    const { data, error } = await admin.rpc('apply_billing_payment_success', {
      p_payment_id: payment.id,
      p_provider_transaction_id: statusRes.transaction_id ?? null,
      p_provider_payment_type: statusRes.payment_type ?? null,
      p_paid_at: start.toISOString(),
      p_period_start: start.toISOString(),
      p_period_end: end.toISOString(),
      p_raw: statusRes,
    });
    if (error) throw error;
    const row = Array.isArray(data) ? (data[0] as any) : null;
    const applied = row?.applied === true;
    return { applied, normalized, result: data };
  }

  // Non-success updates
  const update: any = {
    status: normalized,
    provider_transaction_id: statusRes.transaction_id ?? payment.provider_transaction_id,
    provider_payment_type: statusRes.payment_type ?? payment.provider_payment_type,
    raw_provider_response: statusRes,
    updated_at: new Date().toISOString(),
  };
  if (normalized === 'failed' || normalized === 'expired' || normalized === 'canceled') {
    update.failure_reason = statusRes.status_message || statusRes.transaction_status || normalized;
  }
  await admin.from('billing_payments').update(update).eq('id', payment.id).in('status', ['pending', 'processing']);
  return { applied: false, normalized };
}

billingRoutes.post('/payments/:id/reconcile', async (c) => {
  const auth = await requireBillingAdmin(c);
  if (!auth.ok) return auth.res;
  const id = c.req.param('id');
  const { data: payment, error } = await auth.admin.from('billing_payments').select('*').eq('billing_account_id', auth.billingAccountId).eq('id', id).maybeSingle();
  if (error) return jsonError(c, 500, 'Gagal memuat pembayaran.');
  if (!payment) return jsonError(c, 404, 'Pembayaran tidak ditemukan.');

  let config;
  try { config = resolveMidtransConfig(c.env as any); } catch (err: any) { return jsonError(c, 503, err?.message || 'Konfigurasi payment gateway belum lengkap.'); }
  if (config.isProduction) return jsonError(c, 503, 'Pemrosesan pembayaran produksi belum diaktifkan.');

  let statusRes;
  try {
    statusRes = await getMidtransTransactionStatus(config, payment.provider_order_id);
  } catch (err: any) {
    if (Number(err?.status) === 404) {
      if (!isBillingPaymentExpired(payment)) {
        return c.json({ ok: true, status: payment.status });
      }
      const { error: updateError } = await auth.admin.from('billing_payments').update({
        status: 'expired',
        failure_reason: 'Waktu pembayaran telah berakhir.',
        updated_at: new Date().toISOString(),
      }).eq('id', payment.id).in('status', ['pending', 'processing']);
      if (updateError) return jsonError(c, 500, 'Gagal memperbarui pembayaran yang kedaluwarsa.');
      return c.json({ ok: true, status: 'expired' });
    }
    console.error('midtrans.getStatus failed', err);
    return jsonError(c, 502, 'Gagal memeriksa status pembayaran ke Midtrans.');
  }

  // Verify amount/currency basics
  if (!matchesMidtransPayment(statusRes, payment.provider_order_id, Number(payment.amount_idr))) {
    await auth.admin.from('billing_payments').update({
      raw_provider_response: statusRes as any,
      updated_at: new Date().toISOString(),
    }).eq('id', payment.id).in('status', ['pending', 'processing']);
    return jsonError(c, 502, 'Detail pembayaran dari provider tidak sesuai.');
  }

  try {
    const result = await applyVerifiedMidtransStatus(auth.admin, payment, statusRes);
    if ((result as any).applied) {
      try {
        const { sendSlackMessage } = await import('../lib/slack');
        await sendSlackMessage(
          { botToken: (c.env as any).SLACK_BOT_TOKEN, channelId: (c.env as any).SLACK_CHANNEL_ID },
          [
            'Postinger billing payment activated (manual reconcile)',
            `Order: ${payment.provider_order_id}`,
            `Plan: ${payment.plan_id} (${payment.billing_interval})`,
            `Amount: IDR ${payment.amount_idr}`,
            `Billing account: ${payment.billing_account_id}`,
          ].join('\n')
        );
      } catch { /* best effort */ }
    }
    return c.json({ ok: true, status: result.normalized, result });
  } catch (err) {
    console.error('applyVerifiedMidtransStatus failed', err);
    return jsonError(c, 500, 'Gagal memperbarui status pembayaran.');
  }
});

billingRoutes.post('/cancel-renewal', async (c) => {
  const auth = await requireBillingAdmin(c);
  if (!auth.ok) return auth.res;
  const { error } = await auth.admin.from('billing_accounts').update({
    cancel_at_period_end: true,
    updated_at: new Date().toISOString(),
  }).eq('id', auth.billingAccountId);
  if (error) return jsonError(c, 500, 'Gagal membatalkan perpanjangan.');
  return c.json({ ok: true, message: 'Perpanjangan otomatis/manual berikutnya dibatalkan. Akses paket aktif tetap berlaku sampai akhir periode.' });
});

async function loadOwnedPayment(admin: any, billingAccountId: string, paymentId: string) {
  const { data, error } = await admin
    .from('billing_payments')
    .select('*')
    .eq('billing_account_id', billingAccountId)
    .eq('id', paymentId)
    .maybeSingle();
  return { data, error };
}

function isLocallyCancelablePayment(status: string | null | undefined): boolean {
  return status === 'pending' || status === 'processing';
}

async function markPaymentCanceled(admin: any, payment: any, statusRes: any, reason: string) {
  const update: any = {
    status: 'canceled',
    provider_transaction_id: statusRes?.transaction_id ?? payment.provider_transaction_id,
    provider_payment_type: statusRes?.payment_type ?? payment.provider_payment_type,
    raw_provider_response: statusRes ?? payment.raw_provider_response,
    failure_reason: reason,
    updated_at: new Date().toISOString(),
  };
  const { error } = await admin
    .from('billing_payments')
    .update(update)
    .eq('id', payment.id)
    .in('status', ['pending', 'processing']);
  if (error) return { error, currentStatus: undefined as string | undefined };

  // Guard against a concurrent settlement winning the DB race.
  const { data: current } = await admin
    .from('billing_payments')
    .select('status')
    .eq('billing_account_id', payment.billing_account_id)
    .eq('id', payment.id)
    .maybeSingle();
  const currentStatus = (current?.status as string | undefined) ?? undefined;
  if (currentStatus === 'succeeded') {
    return { error: null, currentStatus, racedToSucceeded: true };
  }
  return { error: null, currentStatus };
}

async function cancelOwnedPayment(c: any, auth: any, paymentId: string) {
  const { data: payment, error } = await loadOwnedPayment(auth.admin, auth.billingAccountId, paymentId);
  if (error) return { error: jsonError(c, 500, 'Gagal memuat pembayaran.') };
  if (!payment) return { error: jsonError(c, 404, 'Pembayaran tidak ditemukan.') };

  if (payment.status === 'succeeded') {
    return { error: jsonError(c, 409, 'Pembayaran yang sudah berhasil tidak dapat dibatalkan.') };
  }
  if (payment.status === 'refunded' || payment.status === 'partially_refunded') {
    return { error: jsonError(c, 409, 'Pembayaran ini tidak dapat dibatalkan.') };
  }
  if (payment.status === 'canceled') {
    return { ok: true as const, status: 'canceled' as const, payment, already: true as const };
  }
  if (payment.status === 'failed' || payment.status === 'expired') {
    return { ok: true as const, status: payment.status as string, payment, already: true as const };
  }
  if (!isLocallyCancelablePayment(payment.status)) {
    return { error: jsonError(c, 409, 'Status pembayaran ini tidak dapat dibatalkan.') };
  }

  let config: ReturnType<typeof resolveMidtransConfig>;
  try {
    config = resolveMidtransConfig(c.env as any);
  } catch (err: any) {
    return { error: jsonError(c, 503, err?.message || 'Konfigurasi payment gateway belum lengkap.') };
  }
  if (config.isProduction) return { error: jsonError(c, 503, 'Pemrosesan pembayaran produksi belum diaktifkan.') };

  let statusRes: any;
  try {
    statusRes = await getMidtransTransactionStatus(config, payment.provider_order_id);
  } catch (err: any) {
    if (Number(err?.status) === 404) {
      // Provider has no transaction for this order (Snap session never completed / no provider tx).
      // Only safe to mark canceled when our record is still open and not succeeded.
      const marked = await markPaymentCanceled(auth.admin, payment, null, 'canceled_before_provider_transaction');
      if (marked.error) return { error: jsonError(c, 500, 'Gagal membatalkan pembayaran.') };
      if (marked.racedToSucceeded) return { error: jsonError(c, 409, 'Pembayaran sudah berhasil dan tidak dapat dibatalkan.') };
      return { ok: true as const, status: 'canceled' as const, payment, canceled: true as const };
    }
    console.error('midtrans.getStatus before cancel failed', err);
    return { error: jsonError(c, 502, 'Gagal memeriksa status pembayaran ke Midtrans. Coba lagi.') };
  }

  if (!matchesMidtransPayment(statusRes, payment.provider_order_id, Number(payment.amount_idr))) {
    return { error: jsonError(c, 502, 'Detail pembayaran dari provider tidak sesuai. Pembatalan dihentikan.') };
  }

  const normalized = normalizeMidtransStatus(statusRes);
  if (normalized === 'succeeded') {
    // Sync local state (idempotent) and refuse cancellation.
    try { await applyVerifiedMidtransStatus(auth.admin, payment, statusRes); } catch (e) { console.error('sync succeeded before cancel failed', e); }
    return { error: jsonError(c, 409, 'Pembayaran sudah berhasil dan tidak dapat dibatalkan.') };
  }
  if (normalized === 'canceled' || normalized === 'expired' || normalized === 'failed') {
    try { await applyVerifiedMidtransStatus(auth.admin, payment, statusRes); } catch (e) { console.error('sync terminal before cancel failed', e); }
    return { ok: true as const, status: normalized, payment, already: true as const };
  }
  if (!isMidtransCancelableStatus(statusRes)) {
    return { error: jsonError(c, 409, 'Transaksi ini tidak dapat dibatalkan pada status provider saat ini. Silakan periksa status.') };
  }

  let cancelRes: any;
  try {
    cancelRes = await cancelMidtransTransaction(config, payment.provider_order_id);
  } catch (err: any) {
    // Cancellation can race with settlement/webhook. Re-check authoritative status.
    try {
      const recheck = await getMidtransTransactionStatus(config, payment.provider_order_id);
      if (matchesMidtransPayment(recheck, payment.provider_order_id, Number(payment.amount_idr))) {
        const recheckNormalized = normalizeMidtransStatus(recheck);
        if (recheckNormalized === 'succeeded') {
          try { await applyVerifiedMidtransStatus(auth.admin, payment, recheck); } catch (e) { console.error('sync after cancel race failed', e); }
          return { error: jsonError(c, 409, 'Pembayaran sudah berhasil dan tidak dapat dibatalkan.') };
        }
        if (recheckNormalized === 'canceled' || recheckNormalized === 'expired' || recheckNormalized === 'failed') {
          try { await applyVerifiedMidtransStatus(auth.admin, payment, recheck); } catch (e) { console.error('sync terminal after cancel error failed', e); }
          return { ok: true as const, status: recheckNormalized, payment, already: true as const };
        }
      }
    } catch (recheckErr: any) {
      if (Number(recheckErr?.status) === 404) {
        const marked = await markPaymentCanceled(auth.admin, payment, null, 'canceled_before_provider_transaction');
        if (marked.error) return { error: jsonError(c, 500, 'Gagal membatalkan pembayaran.') };
        if (marked.racedToSucceeded) return { error: jsonError(c, 409, 'Pembayaran sudah berhasil dan tidak dapat dibatalkan.') };
        return { ok: true as const, status: 'canceled' as const, payment, canceled: true as const };
      }
      console.error('midtrans status recheck after cancel failure failed', recheckErr);
    }
    console.error('midtrans.cancel failed', err);
    return { error: jsonError(c, 502, 'Gagal membatalkan transaksi di Midtrans. Status belum diubah; silakan periksa status.') };
  }

  if (!matchesMidtransPayment(cancelRes, payment.provider_order_id, Number(payment.amount_idr))) {
    // Verify via status endpoint before making any local transition.
    try {
      const verify = await getMidtransTransactionStatus(config, payment.provider_order_id);
      if (matchesMidtransPayment(verify, payment.provider_order_id, Number(payment.amount_idr))) {
        const vn = normalizeMidtransStatus(verify);
        if (vn === 'succeeded') {
          try { await applyVerifiedMidtransStatus(auth.admin, payment, verify); } catch (e) { console.error('sync verify succeeded failed', e); }
          return { error: jsonError(c, 409, 'Pembayaran sudah berhasil dan tidak dapat dibatalkan.') };
        }
        if (vn === 'canceled') {
          const marked = await markPaymentCanceled(auth.admin, payment, verify, verify.status_message || 'canceled');
          if (marked.error) return { error: jsonError(c, 500, 'Pembatalan terverifikasi tetapi gagal disimpan.') };
          if (marked.racedToSucceeded) return { error: jsonError(c, 409, 'Pembayaran sudah berhasil dan tidak dapat dibatalkan.') };
          return { ok: true as const, status: 'canceled' as const, payment, canceled: true as const };
        }
      }
    } catch (e) {
      console.error('verify cancel mismatch failed', e);
    }
    return { error: jsonError(c, 502, 'Respons pembatalan dari provider tidak dapat diverifikasi. Silakan periksa status.') };
  }

  const cancelNormalized = normalizeMidtransStatus(cancelRes);
  if (cancelNormalized === 'succeeded') {
    try { await applyVerifiedMidtransStatus(auth.admin, payment, cancelRes); } catch (e) { console.error('sync cancel success conflict failed', e); }
    return { error: jsonError(c, 409, 'Pembayaran sudah berhasil dan tidak dapat dibatalkan.') };
  }
  if (cancelNormalized !== 'canceled') {
    // Unexpected state; verify via authoritative status.
    try {
      const verify = await getMidtransTransactionStatus(config, payment.provider_order_id);
      if (matchesMidtransPayment(verify, payment.provider_order_id, Number(payment.amount_idr))) {
        const vn = normalizeMidtransStatus(verify);
        if (vn === 'canceled') {
          const marked = await markPaymentCanceled(auth.admin, payment, verify, verify.status_message || 'canceled');
          if (marked.error) return { error: jsonError(c, 500, 'Pembatalan terverifikasi tetapi gagal disimpan.') };
          if (marked.racedToSucceeded) return { error: jsonError(c, 409, 'Pembayaran sudah berhasil dan tidak dapat dibatalkan.') };
          return { ok: true as const, status: 'canceled' as const, payment, canceled: true as const };
        }
        if (vn === 'succeeded') {
          try { await applyVerifiedMidtransStatus(auth.admin, payment, verify); } catch (e) { console.error('sync verify success failed', e); }
          return { error: jsonError(c, 409, 'Pembayaran sudah berhasil dan tidak dapat dibatalkan.') };
        }
        if (vn === 'expired' || vn === 'failed') {
          try { await applyVerifiedMidtransStatus(auth.admin, payment, verify); } catch (e) { console.error('sync verify terminal failed', e); }
          return { ok: true as const, status: vn, payment, already: true as const };
        }
      }
    } catch (e) {
      console.error('post-cancel verify failed', e);
    }
    return { error: jsonError(c, 502, 'Status pembatalan belum dapat diverifikasi. Silakan periksa status pembayaran.') };
  }

  const marked = await markPaymentCanceled(auth.admin, payment, cancelRes, cancelRes.status_message || 'canceled');
  if (marked.error) return { error: jsonError(c, 500, 'Pembatalan berhasil di Midtrans tetapi gagal disimpan. Silakan periksa status.') };
  if (marked.racedToSucceeded) return { error: jsonError(c, 409, 'Pembayaran sudah berhasil dan tidak dapat dibatalkan.') };
  return { ok: true as const, status: 'canceled' as const, payment, canceled: true as const };
}

billingRoutes.post('/payments/:id/cancel', async (c) => {
  const auth = await requireBillingAdmin(c);
  if (!auth.ok) return auth.res;
  const result = await cancelOwnedPayment(c, auth, c.req.param('id'));
  if ('error' in result) return result.error;
  return c.json({ ok: true, status: result.status });
});

billingRoutes.post('/payments/:id/change-method', async (c) => {
  const auth = await requireBillingAdmin(c);
  if (!auth.ok) return auth.res;
  const paymentId = c.req.param('id');
  const { data: payment, error } = await loadOwnedPayment(auth.admin, auth.billingAccountId, paymentId);
  if (error) return jsonError(c, 500, 'Gagal memuat pembayaran.');
  if (!payment) return jsonError(c, 404, 'Pembayaran tidak ditemukan.');
  if (!isLocallyCancelablePayment(payment.status)) {
    if (payment.status === 'succeeded') return jsonError(c, 409, 'Pembayaran yang sudah berhasil tidak dapat diganti metodenya.');
    return jsonError(c, 409, 'Hanya transaksi yang masih menunggu pembayaran yang dapat diganti metodenya.');
  }

  let config: ReturnType<typeof resolveMidtransConfig>;
  try {
    config = resolveMidtransConfig(c.env as any);
  } catch (err: any) {
    return jsonError(c, 503, err?.message || 'Konfigurasi payment gateway belum lengkap.');
  }
  if (config.isProduction) return jsonError(c, 503, 'Pembayaran produksi belum diaktifkan.');

  const cancelResult = await cancelOwnedPayment(c, auth, paymentId);
  if ('error' in cancelResult) return cancelResult.error;
  // cancelOwnedPayment already verified with Midtrans (or confirmed no provider tx / already terminal).
  // It only returns ok for canceled/expired/failed terminal states, never for succeeded.

  const checkout = await createCheckoutPayment(c, auth, {
    plan: payment.plan_id,
    billingInterval: payment.billing_interval,
    billingMode: payment.billing_mode,
  }, config);
  if ('error' in checkout) {
    // Old payment is already canceled/terminal. Return a clear error so UI can recover.
    return checkout.error;
  }
  return c.json({ ok: true, previousStatus: cancelResult.status, payment: checkout.payment });
});

// Public webhook (no auth middleware). Signature verified.
billingRoutes.post('/webhook/midtrans', async (c) => {
  const admin = createSupabaseAdmin((c.env as any).SUPABASE_URL, (c.env as any).SUPABASE_SERVICE_ROLE_KEY);
  const payload = await c.req.json().catch(() => null);
  if (!payload || typeof payload !== 'object') return c.json({ error: 'Invalid payload' }, 400);

  let config;
  try { config = resolveMidtransConfig(c.env as any); } catch { return c.json({ error: 'Payment not configured' }, 503); }
  if (config.isProduction) return c.json({ error: 'Production payment processing is disabled' }, 503);

  const orderId = String((payload as any).order_id ?? '');
  const statusCode = String((payload as any).status_code ?? '');
  const grossAmount = String((payload as any).gross_amount ?? '');
  const signatureKey = String((payload as any).signature_key ?? '');
  const transactionStatus = String((payload as any).transaction_status ?? '');
  const transactionId = String((payload as any).transaction_id ?? '');

  if (!orderId || !statusCode || !grossAmount || !signatureKey) {
    return c.json({ error: 'Missing required fields' }, 400);
  }

  const validSig = await verifyMidtransNotificationSignature(config.signatureSecretKey, {
    order_id: orderId,
    status_code: statusCode,
    gross_amount: grossAmount,
    signature_key: signatureKey,
  });
  if (!validSig) return c.json({ error: 'Invalid signature' }, 401);

  // Dedup event (include order_id to avoid cross-order collisions when transaction_id is absent)
  const eventKey = `${orderId}:${transactionId || 'na'}:${transactionStatus}:${statusCode}`;
  const { data: existingEvent } = await admin.from('billing_webhook_events').select('id, processing_status').eq('provider', 'midtrans').eq('event_key', eventKey).maybeSingle();
  if (existingEvent?.processing_status === 'processed') {
    return c.json({ ok: true, deduped: true });
  }
  await admin.from('billing_webhook_events').upsert({
    provider: 'midtrans',
    event_key: eventKey,
    provider_order_id: orderId,
    provider_transaction_id: transactionId || null,
    payload: payload as any,
    processing_status: 'processing',
    received_at: new Date().toISOString(),
  }, { onConflict: 'provider,event_key' });

  const { data: payment } = await admin.from('billing_payments').select('*').eq('provider_order_id', orderId).maybeSingle();
  if (!payment) {
    await admin.from('billing_webhook_events').update({ processing_status: 'ignored', error_message: 'payment_not_found', processed_at: new Date().toISOString() }).eq('provider', 'midtrans').eq('event_key', eventKey);
    return c.json({ ok: true, ignored: true });
  }

  // Validate amount
  if (!isValidMidtransGrossAmount(grossAmount, Number(payment.amount_idr))) {
    await admin.from('billing_webhook_events').update({ processing_status: 'failed', error_message: 'amount_mismatch', processed_at: new Date().toISOString() }).eq('provider', 'midtrans').eq('event_key', eventKey);
    return c.json({ error: 'Amount mismatch' }, 400);
  }

  // Verify with Midtrans status API (authoritative)
  let statusRes: any = payload;
  try {
    statusRes = await getMidtransTransactionStatus(config, orderId);
  } catch (err) {
    console.error('midtrans status verification failed', err);
    // fall back to signed payload only if cannot verify; but safer to fail processing
    await admin.from('billing_webhook_events').update({ processing_status: 'failed', error_message: 'status_verification_failed', processed_at: new Date().toISOString() }).eq('provider', 'midtrans').eq('event_key', eventKey);
    return c.json({ error: 'Status verification failed' }, 502);
  }

  // Re-validate amount against authoritative status response
  if (!matchesMidtransPayment(statusRes, payment.provider_order_id, Number(payment.amount_idr))) {
    await admin.from('billing_webhook_events').update({ processing_status: 'failed', error_message: 'amount_mismatch', processed_at: new Date().toISOString() }).eq('provider', 'midtrans').eq('event_key', eventKey);
    return c.json({ error: 'Provider payment details mismatch' }, 502);
  }

  try {
    const result = await applyVerifiedMidtransStatus(admin, payment, statusRes);
    if ((result as any).applied) {
      try {
        const { sendSlackMessage } = await import('../lib/slack');
        await sendSlackMessage(
          { botToken: (c.env as any).SLACK_BOT_TOKEN, channelId: (c.env as any).SLACK_CHANNEL_ID },
          [
            'Postinger billing payment activated (webhook)',
            `Order: ${payment.provider_order_id}`,
            `Plan: ${payment.plan_id} (${payment.billing_interval})`,
            `Amount: IDR ${payment.amount_idr}`,
            `Billing account: ${payment.billing_account_id}`,
          ].join('\n')
        );
      } catch { /* best effort */ }
    }
    await admin.from('billing_webhook_events').update({ processing_status: 'processed', payment_id: payment.id, processed_at: new Date().toISOString(), error_message: null }).eq('provider', 'midtrans').eq('event_key', eventKey);
    return c.json({ ok: true });
  } catch (err) {
    console.error('webhook apply failed', err);
    await admin.from('billing_webhook_events').update({ processing_status: 'failed', error_message: 'apply_failed', processed_at: new Date().toISOString() }).eq('provider', 'midtrans').eq('event_key', eventKey);
    return c.json({ error: 'Processing failed' }, 500);
  }
});
