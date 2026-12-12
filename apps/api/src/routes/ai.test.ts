import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@jadwaloka/db';
import { app } from '../index';
import { TEST_ENV, USER_ID, createBuilder } from '../test/helpers';

const originalFetch = globalThis.fetch;
const mockGetUser = mock();
const mockFrom = mock();
const auth = { Authorization: 'Bearer jwt', 'Content-Type': 'application/json' };

function envWithAi() {
  return { ...TEST_ENV, GROQ_API_KEY: 'test-key', GROQ_API_URL: 'https://groq.test/v1/chat/completions', GROQ_MODEL: 'llama-test' };
}

describe('AI caption generation', () => {
  beforeEach(() => {
    mockGetUser.mockReset();
    mockFrom.mockReset();
    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation((() => ({ auth: { getUser: mockGetUser }, from: mockFrom })) as any);
    spyOn(dbModule, 'createSupabaseUser').mockImplementation((() => ({ from: mockFrom })) as any);
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID, email: 'u@test.id' } }, error: null });
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      return createBuilder({ data: null, error: null });
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    mock.restore();
  });

  it('rejects invalid input', async () => {
    const res = await app.request('http://localhost/v1/ai/caption', { method: 'POST', headers: auth, body: JSON.stringify({ topic: 'a' }) }, envWithAi());
    expect(res.status).toBe(400);
  });

  it('returns not-configured when provider key missing', async () => {
    const res = await app.request('http://localhost/v1/ai/caption', { method: 'POST', headers: auth, body: JSON.stringify({ topic: 'Promo kopi pagi', language: 'id', tone: 'santai', platforms: ['instagram'] }) }, TEST_ENV);
    expect(res.status).toBe(503);
    const body = await res.json() as any;
    expect(body.error).toContain('belum dikonfigurasi');
  });

  it('returns structured caption and hashtags without leaking secrets', async () => {
    const fetchMock = mock(async (url: string, init: any) => {
      // ensure no token/private data sent
      const body = JSON.parse(init.body);
      expect(url).toBe('https://groq.test/v1/chat/completions');
      expect(init.headers.Authorization).toBe('Bearer test-key');
      expect(JSON.stringify(body)).not.toContain('access_token');
      expect(JSON.stringify(body)).not.toContain('refresh_token');
      expect(JSON.stringify(body)).not.toContain(USER_ID);
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ caption: 'Ngopi pagi bikin semangat! #kopi', hashtags: ['#kopi', 'umkm', '#pagi'] }) } }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    globalThis.fetch = (fetchMock) as unknown as typeof fetch;
    const res = await app.request('http://localhost/v1/ai/caption', { method: 'POST', headers: auth, body: JSON.stringify({ topic: 'Promo kopi pagi untuk UMKM', language: 'id', tone: 'promosi', platforms: ['instagram'], keywords: 'kopi, pagi' }) }, envWithAi());
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.caption).toContain('Ngopi pagi');
    expect(body.hashtags).toContain('#kopi');
    expect(body.hashtags).toContain('#umkm');
    expect(body.meta.draft).toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('handles provider timeout', async () => {
    globalThis.fetch = (mock(async () => { throw Object.assign(new Error('aborted'), { name: 'TimeoutError' }); })) as unknown as typeof fetch;
    const res = await app.request('http://localhost/v1/ai/caption', { method: 'POST', headers: auth, body: JSON.stringify({ topic: 'Promo kopi pagi' }) }, envWithAi());
    expect(res.status).toBe(502);
    const body = await res.json() as any;
    expect(body.error).toMatch(/timeout/i);
  });

  it('handles provider quota/rate limit', async () => {
    globalThis.fetch = (mock(async () => new Response('quota', { status: 429 }))) as unknown as typeof fetch;
    const res = await app.request('http://localhost/v1/ai/caption', { method: 'POST', headers: auth, body: JSON.stringify({ topic: 'Promo kopi pagi' }) }, envWithAi());
    expect(res.status).toBe(429);
  });

  it('handles malformed provider response', async () => {
    globalThis.fetch = (mock(async () => new Response(JSON.stringify({ choices: [{ message: { content: 'not json' } }] }), { status: 200 }))) as unknown as typeof fetch;
    const res = await app.request('http://localhost/v1/ai/caption', { method: 'POST', headers: auth, body: JSON.stringify({ topic: 'Promo kopi pagi' }) }, envWithAi());
    expect(res.status).toBe(502);
    const body = await res.json() as any;
    expect(body.error).toMatch(/tidak bisa dipahami|tidak valid/i);
  });

  it('handles provider non-2xx error without leaking body', async () => {
    globalThis.fetch = (mock(async () => new Response('secret internal', { status: 500 }))) as unknown as typeof fetch;
    const res = await app.request('http://localhost/v1/ai/caption', { method: 'POST', headers: auth, body: JSON.stringify({ topic: 'Promo kopi pagi' }) }, envWithAi());
    expect(res.status).toBe(502);
    const body = await res.json() as any;
    expect(body.error).not.toContain('secret internal');
  });
});

describe('AI template generation', () => {
  beforeEach(() => {
    mockGetUser.mockReset();
    mockFrom.mockReset();
    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation((() => ({ auth: { getUser: mockGetUser }, from: mockFrom })) as any);
    spyOn(dbModule, 'createSupabaseUser').mockImplementation((() => ({ from: mockFrom })) as any);
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID, email: 'u@test.id' } }, error: null });
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      return createBuilder({ data: null, error: null });
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    mock.restore();
  });

  it('rejects invalid input', async () => {
    const res = await app.request('http://localhost/v1/ai/template', { method: 'POST', headers: auth, body: JSON.stringify({ topic: 'hi' }) }, envWithAi());
    expect(res.status).toBe(400);
  });

  it('returns not-configured when provider key missing', async () => {
    const res = await app.request('http://localhost/v1/ai/template', { method: 'POST', headers: auth, body: JSON.stringify({ topic: 'Promo kopi pagi', language: 'id', tone: 'promosi' }) }, TEST_ENV);
    expect(res.status).toBe(503);
    const body = await res.json() as any;
    expect(body.error).toContain('belum dikonfigurasi');
  });

  it('returns structured title, caption, and hashtags clamped to template limits without leaking secrets', async () => {
    const longTitle = 'A'.repeat(150);
    const fetchMock = mock(async (url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(url).toBe('https://groq.test/v1/chat/completions');
      expect(init.headers.Authorization).toBe('Bearer test-key');
      expect(JSON.stringify(body)).not.toContain('access_token');
      expect(JSON.stringify(body)).not.toContain('refresh_token');
      expect(JSON.stringify(body)).not.toContain(USER_ID);
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ title: longTitle, caption: 'Promo spesial [Nama Produk] hari ini!', hashtags: ['#promo', 'umkm', '#promo'] }) } }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    globalThis.fetch = (fetchMock) as unknown as typeof fetch;
    const res = await app.request('http://localhost/v1/ai/template', { method: 'POST', headers: auth, body: JSON.stringify({ topic: 'Promo mingguan produk UMKM', language: 'id', tone: 'promosi', outputSize: 'medium' }) }, envWithAi());
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.title.length).toBeLessThanOrEqual(120);
    expect(body.caption).toContain('Promo spesial');
    expect(body.hashtags).toEqual(['#promo', '#umkm']);
    expect(body.meta.draft).toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('handles missing title in provider response', async () => {
    globalThis.fetch = (mock(async () => new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ title: '   ', caption: 'Isi caption', hashtags: ['#test'] }) } }],
    }), { status: 200 }))) as unknown as typeof fetch;
    const res = await app.request('http://localhost/v1/ai/template', { method: 'POST', headers: auth, body: JSON.stringify({ topic: 'Promo kopi pagi' }) }, envWithAi());
    expect(res.status).toBe(502);
  });

  it('handles provider timeout and rate limit', async () => {
    globalThis.fetch = (mock(async () => { throw Object.assign(new Error('aborted'), { name: 'TimeoutError' }); })) as unknown as typeof fetch;
    const timeoutRes = await app.request('http://localhost/v1/ai/template', { method: 'POST', headers: auth, body: JSON.stringify({ topic: 'Promo kopi pagi' }) }, envWithAi());
    expect(timeoutRes.status).toBe(502);

    globalThis.fetch = (mock(async () => new Response('quota', { status: 429 }))) as unknown as typeof fetch;
    const limitRes = await app.request('http://localhost/v1/ai/template', { method: 'POST', headers: auth, body: JSON.stringify({ topic: 'Promo kopi pagi' }) }, envWithAi());
    expect(limitRes.status).toBe(429);
  });
});
