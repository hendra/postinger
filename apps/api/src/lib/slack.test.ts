import { afterEach, describe, expect, it, vi } from 'vitest';
import { sendSlackMessage } from './slack';

describe('sendSlackMessage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is a safe no-op when Slack config is missing', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const result = await sendSlackMessage({ botToken: '', channelId: '' }, 'hello');

    expect(result).toEqual({ ok: false, skipped: true, error: 'not_configured' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('sends expected Slack payload', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await sendSlackMessage({ botToken: 'xoxb-test', channelId: 'C123' }, 'Signup: user@example.com');

    expect(result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://slack.com/api/chat.postMessage');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer xoxb-test');
    expect(JSON.parse(String(init.body))).toEqual({ channel: 'C123', text: 'Signup: user@example.com' });
  });

  it('retries once after failure then succeeds', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, error: 'ratelimited' }), { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const result = await sendSlackMessage({ botToken: 'xoxb-test', channelId: 'C123' }, 'hello');

    expect(result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('returns safe failure after retry and does not log token', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: false, error: 'invalid_auth' }), { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const result = await sendSlackMessage({ botToken: 'xoxb-secret-token', channelId: 'C123' }, 'hello');

    expect(result).toEqual({ ok: false, error: 'invalid_auth' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toContain('xoxb-secret-token');
    expect(logged).toContain('slack_notification_failed');
  });
});
