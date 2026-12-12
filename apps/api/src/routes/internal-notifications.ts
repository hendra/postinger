import { Hono } from 'hono';
import { z } from 'zod';
import { sendSlackMessage } from '../lib/slack';
import type { AppEnv } from '../types';

export const internalNotificationRoutes = new Hono<AppEnv>();

const SignupPayloadSchema = z.object({
  type: z.string().optional(),
  table: z.string().optional(),
  schema: z.string().optional(),
  record: z.object({
    id: z.string().uuid(),
    email: z.string().email(),
    created_at: z.string().min(1).refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid timestamp'),
  }),
});

function getWebhookSecret(c: { req: { header: (name: string) => string | undefined } }): string | null {
  const header = c.req.header('x-signup-webhook-secret');
  if (typeof header === 'string' && header.trim() !== '') return header.trim();
  const auth = c.req.header('authorization');
  if (typeof auth === 'string') {
    const m = auth.match(/^Bearer\s+(.+)$/i);
    if (m?.[1]?.trim()) return m[1].trim();
  }
  return null;
}

function secretsMatch(provided: string, expected: string): boolean {
  // Constant-time-ish compare to avoid trivial timing leaks.
  if (provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < provided.length; i++) diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

internalNotificationRoutes.post('/signup', async (c) => {
  const expectedSecret = c.env.SUPABASE_SIGNUP_WEBHOOK_SECRET?.trim();
  if (!expectedSecret) {
    // Misconfiguration: do not allow unauthenticated access.
    return c.json({ error: 'Webhook not configured.' }, 503);
  }

  const provided = getWebhookSecret(c);
  if (!provided || !secretsMatch(provided, expectedSecret)) {
    return c.json({ error: 'Unauthorized.' }, 401);
  }

  const raw = await c.req.json().catch(() => null);
  const parsed = SignupPayloadSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'Invalid payload.' }, 400);
  }

  const { id, email, created_at } = parsed.data.record;
  const environment = (c.env.API_PUBLIC_URL || '').includes('localhost') ? 'development'
    : (c.env.API_PUBLIC_URL || '').includes('workers.dev') ? 'staging'
    : c.env.API_PUBLIC_URL ? 'production' : 'unknown';

  const text = [
    'Jadwaloka signup',
    `Event: user.signup`,
    `Email: ${email}`,
    `User ID: ${id}`,
    `Created at: ${created_at}`,
    `Environment: ${environment}`,
  ].join('\n');

  const result = await sendSlackMessage(
    { botToken: c.env.SLACK_BOT_TOKEN, channelId: c.env.SLACK_CHANNEL_ID },
    text
  );

  if (!result.ok && !result.skipped) {
    console.warn('signup_slack_notification_failed', {
      event: 'user.signup',
      ok: false,
      error: result.error ?? 'unknown',
    });
  }

  // Webhook delivery is at-least-once; Slack failures must not fail the webhook.
  return c.json({ ok: true, notified: result.ok === true }, 200);
});
