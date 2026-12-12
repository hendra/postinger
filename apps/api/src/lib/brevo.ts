import type { TypedSupabaseClient } from '@jadwaloka/db';

const BREVO_SMTP_URL = 'https://api.brevo.com/v3/smtp/email';

export interface SendBrevoEmailParams {
  apiKey: string;
  senderEmail?: string;
  senderName?: string;
  toEmail: string;
  toName?: string;
  templateName: string;
  subject: string;
  htmlContent: string;
  supabaseAdmin?: TypedSupabaseClient;
}

export interface SendBrevoEmailResult {
  ok: boolean;
  messageId?: string;
  error?: string;
}

/**
 * Sends a transactional email via Brevo REST API v3 and logs the attempt to email_logs.
 */
export async function sendBrevoEmail(
  params: SendBrevoEmailParams
): Promise<SendBrevoEmailResult> {
  const senderEmail = params.senderEmail ?? 'noreply@jadwaloka.id';
  const senderName = params.senderName ?? 'Jadwaloka.id';

  let ok = false;
  let messageId: string | undefined;
  let errorMessage: string | undefined;

  try {
    const res = await fetch(BREVO_SMTP_URL, {
      method: 'POST',
      headers: {
        'api-key': params.apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { email: senderEmail, name: senderName },
        to: [{ email: params.toEmail, ...(params.toName ? { name: params.toName } : {}) }],
        subject: params.subject,
        htmlContent: params.htmlContent,
      }),
    });

    if (res.ok) {
      const data = (await res.json().catch(() => ({}))) as { messageId?: string };
      ok = true;
      messageId = data.messageId;
    } else {
      const errText = await res.text().catch(() => '');
      errorMessage = `Brevo HTTP ${res.status}${errText ? `: ${errText.slice(0, 300)}` : ''}`;
    }
  } catch (err) {
    errorMessage = err instanceof Error ? err.message : 'Unknown Brevo error';
  }

  if (params.supabaseAdmin) {
    await params.supabaseAdmin.from('email_logs').insert({
      recipient: params.toEmail,
      template_name: params.templateName,
      subject: params.subject,
      status: ok ? 'sent' : 'failed',
      provider_message_id: messageId ?? null,
      error_message: errorMessage ?? null,
    });
  }

  return { ok, messageId, error: errorMessage };
}
