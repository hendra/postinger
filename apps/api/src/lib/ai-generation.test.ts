import { afterEach, describe, expect, it, mock } from 'bun:test';
import { MESSAGES_ID } from '@jadwaloka/shared';
import { generateCaptionWithCredits } from './ai-generation';

const originalFetch = globalThis.fetch;

function makeDb(opts?: { allowed?: boolean; used?: number; rpcError?: boolean }) {
  const calls: any[] = [];
  return {
    calls,
    db: {
      rpc: mock(async (name: string, args: any) => {
        calls.push({ name, args });
        if (opts?.rpcError) return { data: null, error: { message: 'rpc fail' } };
        if (name === 'reserve_billing_ai_credits') {
          const allowed = opts?.allowed ?? true;
          const used = opts?.used ?? 0;
          return { data: [{ allowed, current_count: allowed ? used + 1 : used, remaining: allowed ? 29 : 0, already_applied: false }], error: null };
        }
        if (name === 'finalize_billing_ai_credits') {
          return { data: true, error: null };
        }
        return { data: null, error: null };
      }),
      from: mock(() => ({})),
    } as any,
  };
}

const env = { GROQ_API_KEY: 'k', GROQ_API_URL: 'https://groq.test/v1/chat/completions', GROQ_MODEL: 'm' };

describe('generateCaptionWithCredits', () => {
  afterEach(() => { globalThis.fetch = originalFetch; });

  it('reserves before provider and consumes on success', async () => {
    const { db, calls } = makeDb();
    globalThis.fetch = mock(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ caption: 'Halo', hashtags: ['#a'] }) } }] }), { status: 200 })) as any;
    const res = await generateCaptionWithCredits({ db, env, billingAccountId: 'ba1', planId: 'free', idempotencyKey: 'k1', input: { topic: 'kopi', language: 'id', tone: 'santai', platforms: [], keywords: '', outputSize: 'short' } });
    expect(res.ok).toBe(true);
    expect(calls.map((c) => c.name)).toEqual(['reserve_billing_ai_credits', 'finalize_billing_ai_credits']);
    expect(calls[1].args.p_outcome).toBe('consumed');
    expect(calls[0].args.p_billing_account_id).toBe('ba1');
  });

  it('rejects before provider when credits exhausted', async () => {
    const { db, calls } = makeDb({ allowed: false, used: 30 });
    const fetchMock = mock(async () => new Response('{}', { status: 200 }));
    globalThis.fetch = fetchMock as any;
    const res = await generateCaptionWithCredits({ db, env, billingAccountId: 'ba1', planId: 'free', idempotencyKey: 'k2', input: { topic: 'kopi', language: 'id', tone: 'santai', platforms: [], keywords: '', outputSize: 'short' } });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(429);
      expect(res.error).toBe(MESSAGES_ID.QUOTA_AI_CREDITS_EXCEEDED);
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(calls.map((c) => c.name)).toEqual(['reserve_billing_ai_credits']);
  });

  it('releases reservation on provider failure', async () => {
    const { db, calls } = makeDb();
    globalThis.fetch = mock(async () => new Response('bad', { status: 500 })) as any;
    const res = await generateCaptionWithCredits({ db, env, billingAccountId: 'ba1', planId: 'free', idempotencyKey: 'k3', input: { topic: 'kopi', language: 'id', tone: 'santai', platforms: [], keywords: '', outputSize: 'short' } });
    expect(res.ok).toBe(false);
    expect(calls.map((c) => c.name)).toEqual(['reserve_billing_ai_credits', 'finalize_billing_ai_credits']);
    expect(calls[1].args.p_outcome).toBe('released');
  });

  it('releases reservation on timeout', async () => {
    const { db, calls } = makeDb();
    globalThis.fetch = mock(async () => { throw Object.assign(new Error('aborted'), { name: 'TimeoutError' }); }) as any;
    const res = await generateCaptionWithCredits({ db, env, billingAccountId: 'ba1', planId: 'free', idempotencyKey: 'k4', input: { topic: 'kopi', language: 'id', tone: 'santai', platforms: [], keywords: '', outputSize: 'short' } });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(502);
    expect(calls[1].args.p_outcome).toBe('released');
  });

  it('uses same billing account reservation key for idempotent retries', async () => {
    const { db, calls } = makeDb();
    globalThis.fetch = mock(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ caption: 'Halo', hashtags: [] }) } }] }), { status: 200 })) as any;
    await generateCaptionWithCredits({ db, env, billingAccountId: 'ba1', planId: 'plus', idempotencyKey: 'same', input: { topic: 'kopi', language: 'id', tone: 'santai', platforms: [], keywords: '', outputSize: 'short' } });
    await generateCaptionWithCredits({ db, env, billingAccountId: 'ba1', planId: 'plus', idempotencyKey: 'same', input: { topic: 'kopi', language: 'id', tone: 'santai', platforms: [], keywords: '', outputSize: 'short' } });
    const reserveKeys = calls.filter((c) => c.name === 'reserve_billing_ai_credits').map((c) => c.args.p_reservation_key);
    expect(reserveKeys[0]).toBe(reserveKeys[1]);
    expect(reserveKeys[0]).toContain('ba1:');
  });
});
