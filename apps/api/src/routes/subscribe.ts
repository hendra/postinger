import { Hono } from 'hono';
import { createSupabaseAdmin } from '@jadwaloka/db';
import { MESSAGES_ID, SubscribeSchema } from '@jadwaloka/shared';
import { sendBrevoEmail } from '../lib/brevo';
import type { AppEnv } from '../types';

export const subscribeRoutes = new Hono<AppEnv>();

subscribeRoutes.post('/', async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const parsed = SubscribeSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_EMAIL },
      400
    );
  }

  const email = parsed.data.email.toLowerCase();
  const supabaseAdmin = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);

  const { error: dbError } = await supabaseAdmin.from('newsletter_subscribers').upsert(
    {
      email,
      source: 'website',
      status: 'subscribed',
    },
    { onConflict: 'email' }
  );

  if (dbError) {
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }

  if (c.env.BREVO_API_KEY) {
    await sendBrevoEmail({
      apiKey: c.env.BREVO_API_KEY,
      senderEmail: c.env.BREVO_SENDER_EMAIL,
      senderName: c.env.BREVO_SENDER_NAME,
      toEmail: email,
      templateName: 'newsletter_welcome',
      subject: 'Selamat datang di Jadwaloka.id!',
      htmlContent:
        '<p>Halo!</p><p>Terima kasih telah mendaftar di daftar tunggu dan buletin <strong>Jadwaloka.id</strong>. Kami akan segera mengabari Anda dengan pembaruan dan tips manajemen konten sosial media.</p><p>Salam hangat,<br/>Tim Jadwaloka.id</p>',
      supabaseAdmin,
    });
  }

  return c.json({ ok: true, message: MESSAGES_ID.SUBSCRIBE_SUCCESS }, 201);
});
