import { test, expect } from 'bun:test';
import { createSupabaseAdmin } from '../../../../packages/db/src/index';
import type { PlanId } from '../../../../packages/shared/src/plans';
import { reserveAiCredit } from '../../../../apps/api/src/lib/plans';

const SB = 'http://127.0.0.1:54321';
const service = (await Bun.file('/tmp/opencode/supa_service.txt').text()).trim();
const headers = { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json', Prefer: 'return=representation' };
const db = createSupabaseAdmin(SB, service);

async function admin(path: string, init: RequestInit = {}) {
  const response = await fetch(`${SB}${path}`, { ...init, headers: { ...headers, ...(init.headers as Record<string, string> | undefined) } });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`${init.method ?? 'GET'} ${path} ${response.status}: ${JSON.stringify(body)}`);
  return body;
}

test('concurrent database AI reservations stop at the exact Free, Plus, and Pro limits', async () => {
  expect((await fetch(`${SB}/auth/v1/health`)).ok).toBe(true);
  const accounts: Array<{ userId: string; billingAccountId: string; plan: PlanId; limit: number }> = [];
  try {
    for (const [plan, limit] of [['free', 30], ['plus', 300], ['pro', 1000]] as const) {
      const email = `p5-ai-race-${plan}-${Date.now()}@example.com`;
      const created = await admin('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password: 'Password123!', email_confirm: true }) });
      const workspace = (await admin(`/rest/v1/workspaces?select=billing_account_id&owner_user_id=eq.${created.id}&is_personal=is.true`))[0];
      const billingAccountId = workspace.billing_account_id as string;
      accounts.push({ userId: created.id, billingAccountId, plan, limit });
      if (plan !== 'free') {
        await admin(`/rest/v1/billing_accounts?id=eq.${billingAccountId}`, {
          method: 'PATCH', body: JSON.stringify({ plan, plan_status: 'active' }),
        });
      }

      const results = await Promise.all(Array.from({ length: limit + 1 }, (_, index) => reserveAiCredit(db, {
        billingAccountId,
        planId: plan,
        idempotencyKey: `boundary-${plan}-${index}`,
        timezone: 'Asia/Jakarta',
      })));
      expect(results.filter((result) => result.ok)).toHaveLength(limit);
      expect(results.filter((result) => !result.ok && result.status === 429)).toHaveLength(1);

      const dateParts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit' }).formatToParts(new Date());
      const periodKey = `${dateParts.find((part) => part.type === 'year')!.value}-${dateParts.find((part) => part.type === 'month')!.value}`;
      const persisted = await admin(`/rest/v1/billing_ai_credit_reservations?select=reservation_key,status,amount&period_key=eq.${periodKey}&billing_account_id=eq.${billingAccountId}`);
      expect(persisted).toHaveLength(limit);
      expect(persisted.reduce((sum: number, row: { amount: number }) => sum + row.amount, 0)).toBe(limit);
      expect(persisted.every((row: { status: string }) => row.status === 'reserved')).toBe(true);
    }
  } finally {
    for (const account of accounts) {
      await admin(`/rest/v1/billing_ai_credit_reservations?billing_account_id=eq.${account.billingAccountId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
      const workspaces = await admin(`/rest/v1/workspaces?select=id&owner_user_id=eq.${account.userId}`);
      for (const workspace of workspaces) await admin(`/rest/v1/workspaces?id=eq.${workspace.id}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
      await admin(`/auth/v1/admin/users/${account.userId}`, { method: 'DELETE' });
    }
  }
});
