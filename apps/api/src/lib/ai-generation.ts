import type { PlanId } from '@jadwaloka/shared';
import { generateCaptionWithGroq, type CaptionInput } from './ai-caption';
import { finalizeAiCredit, reserveAiCredit, resolveBillingQuotaTimezone, type PlanDbClient } from './plans';

export type AiCaptionGenerationResult =
  | { ok: true; caption: string; hashtags: string[]; model: string }
  | { ok: false; status: number; error: string; configured?: boolean };

export async function generateCaptionWithCredits(params: {
  db: PlanDbClient;
  env: { GROQ_API_KEY?: string; GROQ_API_URL?: string; GROQ_MODEL?: string };
  billingAccountId: string | null | undefined;
  planId: PlanId;
  idempotencyKey?: string | null;
  input: CaptionInput;
  quotaTimezone?: string | null;
}): Promise<AiCaptionGenerationResult> {
  const quotaTimezone = params.quotaTimezone ?? await resolveBillingQuotaTimezone(params.db, params.billingAccountId);
  const reservation = await reserveAiCredit(params.db, {
    billingAccountId: params.billingAccountId,
    planId: params.planId,
    idempotencyKey: params.idempotencyKey ?? null,
    timezone: quotaTimezone,
  });
  if (!reservation.ok) {
    return { ok: false, status: reservation.status, error: reservation.message };
  }

  const result = await generateCaptionWithGroq(params.env, params.input);
  if (!result.ok) {
    await finalizeAiCredit(params.db, reservation.reservation, 'released');
    return { ok: false, status: result.status, error: result.error, configured: result.configured };
  }

  await finalizeAiCredit(params.db, reservation.reservation, 'consumed');
  return { ok: true, caption: result.caption, hashtags: result.hashtags, model: result.model };
}
