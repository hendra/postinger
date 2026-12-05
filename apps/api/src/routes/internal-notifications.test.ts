import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_ENV } from '../test/helpers';

const { app } = await import('../index');

const ENV = {
  ...TEST_ENV,
  SLACK_BOT_TOKEN: 'xoxb-test-token',
  SLACK_CHANNEL_ID: 'C123',
  SUPABASE_SIGNUP_WEBHOOK_SECRET: 'webhook-secret',
};

const payload = {
  type: 'INSERT',
  table: 'users',
  schema: 'auth',
  record: {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'person@example.com',
    created_at: '2026-12-06T10:00:00.000Z',
  },
};

describe('internal signup notification webhook', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('valid signup webhook sends Slack notification with email and timestamp', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const res = await app.request('http://localhost/v1/internal/notifications/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-signup-webhook-secret': 'webhook-secret' },
      body: JSON.stringify(payload),
    }, ENV);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, notified: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body.channel).toBe('C123');
    expect(body.text).toContain('person@example.com');
    expect(body.text).toContain('2026-12-06T10:00:00.000Z');
    expect(body.text).toContain('user.signup');
    expect(body.text).not.toContain('xoxb-test-token');
  });

  it('rejects invalid webhook secret', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const res = await app.request('http://localhost/v1/internal/notifications/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-signup-webhook-secret': 'wrong' },
      body: JSON.stringify(payload),
    }, ENV);

    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects malformed signup payload safely', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const res = await app.request('http://localhost/v1/internal/notifications/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-signup-webhook-secret': 'webhook-secret' },
      body: JSON.stringify({ record: { email: 'not-an-email' } }),
    }, ENV);

    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('Slack failure does not fail the signup webhook', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: false, error: 'internal' }), { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const res = await app.request('http://localhost/v1/internal/notifications/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-signup-webhook-secret': 'webhook-secret' },
      body: JSON.stringify(payload),
    }, ENV);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, notified: false });
    expect(fetchMock).toHaveBeenCalledTimes(2); // one retry
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toContain('xoxb-test-token');
    expect(logged).not.toContain('webhook-secret');
  });

  it('missing Slack config is a safe no-op', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const res = await app.request('http://localhost/v1/internal/notifications/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-signup-webhook-secret': 'webhook-secret' },
      body: JSON.stringify(payload),
    }, { ...ENV, SLACK_BOT_TOKEN: '', SLACK_CHANNEL_ID: '' });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, notified: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
