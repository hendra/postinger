export interface SlackNotifyConfig {
  botToken?: string;
  channelId?: string;
}

export interface SlackNotifyResult {
  ok: boolean;
  skipped?: boolean;
  error?: string;
}

const SLACK_API_URL = 'https://slack.com/api/chat.postMessage';
const RETRY_DELAY_MS = 250;

function isConfigured(config: SlackNotifyConfig): config is { botToken: string; channelId: string } {
  return typeof config.botToken === 'string' && config.botToken.trim() !== ''
    && typeof config.channelId === 'string' && config.channelId.trim() !== '';
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function safeErrorName(error: unknown): string {
  if (error instanceof Error && error.name) return error.name;
  return 'Error';
}

function redactSensitive(text: string): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9._\-~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/xox[baprs]-[A-Za-z0-9-]+/g, '[REDACTED_SLACK_TOKEN]')
    .replace(/\b(sk|rk|pk)_[A-Za-z0-9_\-]{8,}\b/g, '[REDACTED_KEY]');
}

function safeErrorMessage(error: unknown): string {
  if (error instanceof Error && typeof error.message === 'string' && error.message.trim()) {
    // Keep it short and avoid accidental multiline/structured dumps.
    return redactSensitive(error.message.replace(/\s+/g, ' ')).slice(0, 300);
  }
  return 'Unknown error';
}

export function sanitizeErrorForSlack(error: unknown): { name: string; message: string } {
  return { name: safeErrorName(error), message: safeErrorMessage(error) };
}

async function postOnce(config: { botToken: string; channelId: string }, text: string): Promise<SlackNotifyResult> {
  let response: Response;
  try {
    response = await fetch(SLACK_API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.botToken}`,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify({ channel: config.channelId, text }),
    });
  } catch {
    return { ok: false, error: 'network_error' };
  }

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  const slackOk = !!body && typeof body === 'object' && (body as { ok?: unknown }).ok === true;
  if (response.ok && slackOk) return { ok: true };

  const slackError = !!body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string'
    ? String((body as { error?: unknown }).error)
    : undefined;

  return {
    ok: false,
    error: slackError ?? (response.ok ? 'invalid_slack_response' : `http_${response.status}`),
  };
}

export async function sendSlackMessage(config: SlackNotifyConfig, text: string): Promise<SlackNotifyResult> {
  if (!isConfigured(config)) {
    return { ok: false, skipped: true, error: 'not_configured' };
  }

  const first = await postOnce(config, text);
  if (first.ok) return first;

  // One retry after a short delay.
  await delay(RETRY_DELAY_MS);
  const second = await postOnce(config, text);
  if (second.ok) return second;

  console.warn('slack_notification_failed', {
    ok: false,
    attempts: 2,
    error: second.error ?? first.error ?? 'unknown',
  });
  return { ok: false, error: second.error ?? first.error ?? 'unknown' };
}
