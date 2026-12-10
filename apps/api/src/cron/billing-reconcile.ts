import { createSupabaseAdmin } from '@postinger/db';
import { getMidtransTransactionStatus, normalizeMidtransStatus, resolveMidtransConfig } from '../lib/midtrans';
import { isBillingPaymentExpired, matchesMidtransPayment } from '../lib/billing-payment';
import type { Env } from '../types';

function computePeriodEnd(start: Date, interval: 'monthly' | 'yearly'): Date {
  const d = new Date(start.getTime());
  if (interval === 'yearly') d.setUTCFullYear(d.getUTCFullYear() + 1);
  else {
    const day = d.getUTCDate();
    d.setUTCMonth(d.getUTCMonth() + 1);
    if (d.getUTCDate() < day) d.setUTCDate(0);
  }
  return d;
}

export async function reconcilePendingBillingPayments(env: Env): Promise<{ checked: number; updated: number; failed: number }> {
  const stats = { checked: 0, updated: 0, failed: 0 };
  let config;
  try {
    config = resolveMidtransConfig(env as any);
  } catch {
    return stats; // not configured
  }
  if (config.isProduction) return stats; // production payment processing is not activated

  const admin = createSupabaseAdmin(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
  const nowIso = new Date().toISOString();
  const staleBefore = new Date(Date.now() - 2 * 60_000).toISOString();
  const { data: payments, error } = await admin
    .from('billing_payments')
    .select('*')
    .in('status', ['pending', 'processing'])
    .lt('updated_at', staleBefore)
    .order('updated_at', { ascending: true })
    .limit(20);
  if (error || !payments) return stats;

  for (const payment of payments as any[]) {
    stats.checked++;
    try {
      const statusRes = await getMidtransTransactionStatus(config, payment.provider_order_id);
      if (!matchesMidtransPayment(statusRes as any, payment.provider_order_id, Number(payment.amount_idr))) {
        await admin.from('billing_payments').update({
          raw_provider_response: statusRes as any,
          updated_at: new Date().toISOString(),
        }).eq('id', payment.id).in('status', ['pending', 'processing']);
        stats.failed++;
        continue;
      }
      const normalized = normalizeMidtransStatus(statusRes as any);
      if (normalized === 'succeeded') {
        const paidAt = (statusRes as any).settlement_time || (statusRes as any).transaction_time || nowIso;
        const start = new Date(paidAt);
        const end = computePeriodEnd(start, payment.billing_interval);
        const { data: appliedRows, error: applyErr } = await admin.rpc('apply_billing_payment_success', {
          p_payment_id: payment.id,
          p_provider_transaction_id: (statusRes as any).transaction_id ?? null,
          p_provider_payment_type: (statusRes as any).payment_type ?? null,
          p_paid_at: start.toISOString(),
          p_period_start: start.toISOString(),
          p_period_end: end.toISOString(),
          p_raw: statusRes as any,
        });
        if (applyErr) throw applyErr;
        stats.updated++;
        const applied = Array.isArray(appliedRows) ? (appliedRows[0] as any)?.applied === true : false;
        if (applied) {
          try {
            const { sendSlackMessage } = await import('../lib/slack');
            await sendSlackMessage(
              { botToken: (env as any).SLACK_BOT_TOKEN, channelId: (env as any).SLACK_CHANNEL_ID },
              [
                'Postinger billing payment activated (reconcile)',
                `Order: ${payment.provider_order_id}`,
                `Plan: ${payment.plan_id} (${payment.billing_interval})`,
                `Amount: IDR ${payment.amount_idr}`,
                `Billing account: ${payment.billing_account_id}`,
              ].join('\n')
            );
          } catch { /* best effort */ }
        }
      } else if (['failed', 'expired', 'canceled'].includes(normalized)) {
        await admin.from('billing_payments').update({
          status: normalized,
          provider_transaction_id: (statusRes as any).transaction_id ?? payment.provider_transaction_id,
          provider_payment_type: (statusRes as any).payment_type ?? payment.provider_payment_type,
          failure_reason: (statusRes as any).status_message || (statusRes as any).transaction_status || normalized,
          raw_provider_response: statusRes as any,
          updated_at: new Date().toISOString(),
        }).eq('id', payment.id).in('status', ['pending', 'processing']);
        stats.updated++;
      } else {
        const { error: updateError } = await admin.from('billing_payments').update({
          provider_transaction_id: (statusRes as any).transaction_id ?? payment.provider_transaction_id,
          provider_payment_type: (statusRes as any).payment_type ?? payment.provider_payment_type,
          raw_provider_response: statusRes as any,
          updated_at: new Date().toISOString(),
        }).eq('id', payment.id).in('status', ['pending', 'processing']);
        if (updateError) throw updateError;
        stats.updated++;
      }
    } catch (err) {
      if (Number((err as any)?.status) === 404) {
        const expired = isBillingPaymentExpired(payment);
        const { error: updateError } = await admin.from('billing_payments').update({
          ...(expired ? {
            status: 'expired',
            failure_reason: 'Waktu pembayaran telah berakhir.',
          } : {}),
          updated_at: new Date().toISOString(),
        }).eq('id', payment.id).in('status', ['pending', 'processing']);
        if (updateError) {
          console.error('billing reconcile could not record missing provider transaction', { paymentId: payment.id });
          stats.failed++;
          continue;
        }
        stats.updated++;
        continue;
      }
      console.error('billing reconcile failed', { paymentId: payment.id, err });
      stats.failed++;
    }
  }
  return stats;
}

export async function applyDueBillingPlanChanges(
  env: Pick<Env, 'SUPABASE_URL' | 'SUPABASE_SERVICE_ROLE_KEY'>
): Promise<{ applied: number }> {
  const admin = createSupabaseAdmin(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
  const { data, error } = await admin.rpc('apply_due_billing_plan_changes', { p_limit: 100 });
  if (error) throw error;
  return { applied: (data ?? []).filter((row) => row.applied).length };
}
