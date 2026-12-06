import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@postinger/db';
import * as brevoModule from '../lib/brevo';
import { MESSAGES_ID } from '@postinger/shared';
import { app } from '../index';
import { TEST_ENV, createBuilder } from '../test/helpers';

const originalFetch = globalThis.fetch;
const mockGetUser = mock();
const mockFrom = mock();
const mockSendBrevoEmail = mock(async (..._args: any[]) => ({ ok: true }));

const ENV = {
  ...TEST_ENV,
  SLACK_BOT_TOKEN: 'xoxb-secret-token',
  SLACK_CHANNEL_ID: 'C123',
};

describe('unexpected API error Slack notification', () => {
  beforeEach(() => {
    mockGetUser.mockReset();
    mockFrom.mockReset();
    mockSendBrevoEmail.mockReset().mockResolvedValue({ ok: true });
    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation((() => ({ auth: { getUser: mockGetUser }, from: mockFrom })) as any);
    spyOn(dbModule, 'createSupabaseUser').mockImplementation((() => ({ from: mockFrom })) as any);
    spyOn(brevoModule, 'sendBrevoEmail').mockImplementation((...args: any[]) => mockSendBrevoEmail(...args));
    mockGetUser.mockResolvedValue({ data: { user: { id: '11111111-1111-4111-8111-111111111111', email: 'user@postinger.id' } }, error: null });
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    mock.restore();
  });

  it('sends one sanitized Slack notification for unhandled 500 error', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'newsletter_subscribers') return createBuilder({ data: { id: 'sub-1' }, error: null });
      if (table === 'email_logs') return createBuilder({ data: { id: 'log-1' }, error: null });
      return createBuilder({ data: null, error: null });
    });
    mockSendBrevoEmail.mockRejectedValueOnce(new Error('Brevo down: Authorization=Bearer secret'));
    const fetchMock = mock(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    globalThis.fetch = (fetchMock) as unknown as typeof fetch;
    const errorSpy = spyOn(console, 'error').mockImplementation(() => {});

    const waitUntilPromises: Promise<unknown>[] = [];
    const res = await app.request('http://localhost/v1/subscribe?token=supersecret', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer user-jwt', Cookie: 'session=secret' },
      body: JSON.stringify({ email: 'halo@postinger.id' }),
    }, ENV, { waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p) } as any);
    await Promise.all(waitUntilPromises);

    expect(res.status).toBe(500);
    expect((await res.json() as any).error).toBe(MESSAGES_ID.INTERNAL_ERROR);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://slack.com/api/chat.postMessage');
    const slackBody = JSON.parse(String(init.body));
    expect(slackBody.channel).toBe('C123');
    expect(slackBody.text).toContain('Postinger API unexpected error');
    expect(slackBody.text).toContain('Method: POST');
    expect(slackBody.text).toContain('Path: /v1/subscribe');
    expect(slackBody.text).toContain('Status: 500');
    expect(slackBody.text).toContain('Error: Error:');
    expect(slackBody.text).toContain('Request ID:');

    // Sensitive values must never appear in Slack payload text or logs.
    const slackPayload = String(init.body);
    const logs = JSON.stringify(errorSpy.mock.calls) + JSON.stringify((console.warn as any).mock?.calls ?? []);
    expect(slackPayload).not.toContain('xoxb-secret-token');
    expect(slackPayload).not.toContain('supersecret');
    expect(slackPayload).not.toContain('user-jwt');
    expect(slackPayload).not.toContain('session=secret');
    expect(slackPayload).not.toContain('halo@postinger.id'); // request body should not be included
    expect(slackPayload).not.toContain('Bearer secret');
    expect(slackBody.text).not.toContain('supersecret');
    expect(slackBody.text).not.toContain('user-jwt');
    expect(slackBody.text).not.toContain('session=secret');
    expect(slackBody.text).not.toContain('halo@postinger.id');
    expect(slackBody.text).not.toContain('Bearer secret');
    expect(logs).not.toContain('xoxb-secret-token');
    expect(logs).not.toContain('supersecret');
    expect(logs).not.toContain('user-jwt');
    expect(logs).not.toContain('session=secret');
    expect(logs).not.toContain('halo@postinger.id');
  });

  it('does not notify Slack for expected 4xx responses', async () => {
    const fetchMock = mock();
    globalThis.fetch = (fetchMock) as unknown as typeof fetch;

    const res = await app.request('http://localhost/v1/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'not-an-email' }),
    }, ENV);

    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('missing Slack config is a safe no-op (no fetch call) on unhandled error', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'newsletter_subscribers') return createBuilder({ data: { id: 'sub-1' }, error: null });
      return createBuilder({ data: null, error: null });
    });
    mockSendBrevoEmail.mockRejectedValueOnce(new Error('boom'));
    const fetchMock = mock();
    globalThis.fetch = (fetchMock) as unknown as typeof fetch;
    spyOn(console, 'error').mockImplementation(() => {});

    const res = await app.request('http://localhost/v1/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'halo@postinger.id' }),
    }, { ...ENV, SLACK_BOT_TOKEN: '', SLACK_CHANNEL_ID: '' });

    expect(res.status).toBe(500);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
