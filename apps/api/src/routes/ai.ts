import { Hono } from 'hono';
import { z } from 'zod';
import { MESSAGES_ID, PHASE1_PLATFORMS } from '@jadwaloka/shared';
import { authMiddleware } from '../middleware/auth';
import { workspaceMiddleware } from '../lib/workspace';
import { userRateLimit } from '../middleware/rate-limit';
import { generateTemplateWithGroq } from '../lib/ai-caption';
import { finalizeAiCredit, getWorkspacePlan, reserveAiCredit, resolveBillingQuotaTimezone } from '../lib/plans';
import { generateCaptionWithCredits } from '../lib/ai-generation';
import type { AppEnv } from '../types';

export const aiRoutes = new Hono<AppEnv>();
aiRoutes.use('*', authMiddleware);
aiRoutes.use('*', workspaceMiddleware);

const InputSchema = z.object({
  topic: z.string().trim().min(3, 'Topik/konteks minimal 3 karakter.').max(500, 'Topik/konteks maksimal 500 karakter.'),
  language: z.enum(['id', 'en']).default('id'),
  tone: z.enum(['santai', 'profesional', 'promosi', 'informatif']).default('santai'),
  platforms: z.array(z.enum(PHASE1_PLATFORMS)).max(4).default([]),
  keywords: z.string().trim().max(200, 'Kata kunci maksimal 200 karakter.').optional().default(''),
  outputSize: z.enum(['short', 'medium', 'long']).default('medium'),
});

aiRoutes.post('/caption', userRateLimit('ai:caption', 10, 60_000), async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = InputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT }, 400);
  }

  const workspace = c.get('workspace');
  const supabaseAdmin = c.get('supabaseAdmin');
  const idempotencyKey = c.req.header('Idempotency-Key') ?? null;

  const result = await generateCaptionWithCredits({
    db: supabaseAdmin,
    env: c.env,
    billingAccountId: workspace.billingAccountId,
    planId: getWorkspacePlan(workspace),
    idempotencyKey,
    input: parsed.data,
  });
  if (!result.ok) {
    return c.json({ error: result.error }, result.status as any);
  }

  return c.json({
    caption: result.caption,
    hashtags: result.hashtags,
    meta: { provider: 'groq-compatible', model: result.model, draft: true },
  }, 200);
});

const TemplateInputSchema = z.object({
  topic: z.string().trim().min(3, 'Ide template minimal 3 karakter.').max(500, 'Ide template maksimal 500 karakter.'),
  language: z.enum(['id', 'en']).default('id'),
  tone: z.enum(['santai', 'profesional', 'promosi', 'informatif']).default('santai'),
  outputSize: z.enum(['short', 'medium', 'long']).default('medium'),
});

aiRoutes.post('/template', userRateLimit('ai:template', 10, 60_000), async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = TemplateInputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT }, 400);
  }

  const workspace = c.get('workspace');
  const supabaseAdmin = c.get('supabaseAdmin');
  const idempotencyKey = c.req.header('Idempotency-Key') ?? null;

  const quotaTimezone = await resolveBillingQuotaTimezone(supabaseAdmin, workspace.billingAccountId);
  const reservation = await reserveAiCredit(supabaseAdmin, {
    billingAccountId: workspace.billingAccountId,
    planId: getWorkspacePlan(workspace),
    idempotencyKey,
    timezone: quotaTimezone,
  });
  if (!reservation.ok) {
    return c.json({ error: reservation.message }, reservation.status as any);
  }

  const result = await generateTemplateWithGroq(c.env, parsed.data);
  if (!result.ok) {
    await finalizeAiCredit(supabaseAdmin, reservation.reservation, 'released');
    return c.json({ error: result.error }, result.status as any);
  }

  await finalizeAiCredit(supabaseAdmin, reservation.reservation, 'consumed');

  return c.json({
    title: result.title,
    caption: result.caption,
    hashtags: result.hashtags,
    meta: { provider: 'groq-compatible', model: result.model, draft: true },
  }, 200);
});
