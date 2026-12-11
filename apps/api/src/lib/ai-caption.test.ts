import { afterEach, describe, expect, it } from 'bun:test';
import { generateCaptionWithGroq } from './ai-caption';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

const input = {
  topic: 'menyimpan air hujan di rumah',
  language: 'id' as const,
  tone: 'informatif' as const,
  platforms: ['instagram'],
  keywords: 'hemat air',
  outputSize: 'short' as const,
};

describe('generateCaptionWithGroq', () => {
  it('requests final JSON content for Groq GPT-OSS models', async () => {
    let requestBody: Record<string, unknown> | undefined;
    globalThis.fetch = (async (_input, init) => {
      requestBody = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ caption: 'Hemat air hujan di rumah.', hashtags: ['#hematair'] }) } }],
      }), { status: 200 });
    }) as typeof fetch;

    const result = await generateCaptionWithGroq({
      GROQ_API_KEY: 'test-key',
      GROQ_API_URL: 'https://groq.test/v1/chat/completions',
      GROQ_MODEL: 'openai/gpt-oss-120b',
    }, input);

    expect(result.ok).toBe(true);
    expect(requestBody).toMatchObject({
      model: 'openai/gpt-oss-120b',
      reasoning_effort: 'low',
      include_reasoning: false,
      response_format: { type: 'json_object' },
    });
  });

  it('does not send GPT-OSS-only options to other Groq models', async () => {
    let requestBody: Record<string, unknown> | undefined;
    globalThis.fetch = (async (_input, init) => {
      requestBody = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ caption: 'Hemat air hujan di rumah.', hashtags: [] }) } }],
      }), { status: 200 });
    }) as typeof fetch;

    const result = await generateCaptionWithGroq({
      GROQ_API_KEY: 'test-key',
      GROQ_API_URL: 'https://groq.test/v1/chat/completions',
      GROQ_MODEL: 'some-other-model',
    }, input);

    expect(result.ok).toBe(true);
    expect(requestBody).not.toHaveProperty('reasoning_effort');
    expect(requestBody).not.toHaveProperty('include_reasoning');
  });
});
