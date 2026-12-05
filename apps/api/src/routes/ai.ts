import { Hono } from 'hono';
import { z } from 'zod';
import { CAPTION_MAX_LENGTH, MESSAGES_ID, PHASE1_PLATFORMS } from '@postinger/shared';
import { authMiddleware } from '../middleware/auth';
import { workspaceMiddleware } from '../lib/workspace';
import { userRateLimit } from '../middleware/rate-limit';
import type { AppEnv } from '../types';

export const aiRoutes = new Hono<AppEnv>();
aiRoutes.use('*', authMiddleware);
aiRoutes.use('*', workspaceMiddleware);

const InputSchema = z.object({
  topic: z.string().trim().min(3, 'Topik/konteks minimal 3 karakter.').max(500, 'Topik/konteks maksimal 500 karakter.'),
  language: z.enum(['id', 'en']).default('id'),
  tone: z.enum(['santai', 'profesional', 'promosi', 'informatif']).default('santai'),
  platforms: z.array(z.enum(PHASE1_PLATFORMS)).max(4).default([]),
  keywords: z.string().trim().max(200, 'Kata kunci maksimal 200 karakter.').optional().default(''),
  outputSize: z.enum(['short', 'medium', 'long']).default('medium'),
});

type AiInput = z.infer<typeof InputSchema>;

const DEFAULT_GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const DEFAULT_GROQ_MODEL = 'llama-3.1-8b-instant';

function buildPrompt(input: AiInput) {
  const platformText = input.platforms.length > 0 ? input.platforms.join(', ') : 'umum';
  const lang = input.language === 'id' ? 'Bahasa Indonesia' : 'English';
  const length = input.outputSize === 'short' ? 'singkat (maks 280 karakter)' : input.outputSize === 'long' ? 'panjang tapi tetap dalam batas (maks 900 karakter)' : 'sedang (maks 500 karakter)';
  return {
    system: `Kamu adalah asisten penulis caption media sosial. Jawab HANYA dengan JSON valid tanpa markdown. Format: {"caption":"...","hashtags":["#tag1","#tag2"]}. Caption harus ${length}, bahasa ${lang}, nada ${input.tone}, relevan untuk platform: ${platformText}. Jangan sertakan klaim palsu, jangan menyebut data pribadi. Berikan maksimal 8 hashtag yang relevan.`,
    user: `Topik/konteks: ${input.topic}${input.keywords ? `\nKata kunci: ${input.keywords}` : ''}`,
  };
}

function normalizeResult(raw: unknown): { caption: string; hashtags: string[] } | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as any;
  const caption = typeof obj.caption === 'string' ? obj.caption.trim() : '';
  const hashtagsRaw = Array.isArray(obj.hashtags) ? obj.hashtags : [];
  const hashtags = hashtagsRaw
    .filter((h: unknown) => typeof h === 'string')
    .map((h: string) => h.trim())
    .filter((h: string) => h.length > 0)
    .map((h: string) => (h.startsWith('#') ? h : `#${h.replace(/[^a-zA-Z0-9_]/g, '')}`))
    .filter((h: string) => h.length > 1)
    .slice(0, 8);
  if (!caption) return null;
  return { caption, hashtags };
}

function parseProviderJson(text: string): unknown {
  // tolerate accidental code fences
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  return JSON.parse(cleaned);
}

aiRoutes.post('/caption', userRateLimit('ai:caption', 10, 60_000), async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = InputSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT }, 400);
  }

  const apiKey = c.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    return c.json({ error: 'AI belum dikonfigurasi. Hubungi admin untuk mengatur GROQ_API_KEY.' }, 503);
  }
  const apiUrl = (c.env.GROQ_API_URL?.trim() || DEFAULT_GROQ_URL);
  const model = (c.env.GROQ_MODEL?.trim() || DEFAULT_GROQ_MODEL);

  const prompt = buildPrompt(parsed.data);
  let providerRes: Response;
  try {
    providerRes = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.7,
        max_tokens: 500,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: prompt.system },
          { role: 'user', content: prompt.user },
        ],
      }),
      signal: AbortSignal.timeout(15000),
    });
  } catch (e: any) {
    const msg = e?.name === 'TimeoutError' || e?.name === 'AbortError'
      ? 'Permintaan AI timeout. Coba lagi.'
      : 'Layanan AI tidak dapat dihubungi. Coba lagi.';
    return c.json({ error: msg }, 502);
  }

  if (!providerRes.ok) {
    // Do not leak provider response body/key.
    if (providerRes.status === 429) return c.json({ error: 'Batas penggunaan AI tercapai. Coba lagi nanti.' }, 429);
    if (providerRes.status === 401 || providerRes.status === 403) return c.json({ error: 'Konfigurasi AI tidak valid. Hubungi admin.' }, 502);
    return c.json({ error: 'Gagal menghasilkan caption AI. Coba lagi.' }, 502);
  }

  let json: any;
  try {
    json = await providerRes.json();
  } catch {
    return c.json({ error: 'Respons AI tidak valid. Coba lagi.' }, 502);
  }

  const content = json?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    return c.json({ error: 'Respons AI kosong. Coba lagi.' }, 502);
  }

  let normalized: { caption: string; hashtags: string[] } | null = null;
  try {
    normalized = normalizeResult(parseProviderJson(content));
  } catch {
    normalized = null;
  }
  if (!normalized) {
    return c.json({ error: 'Respons AI tidak bisa dipahami. Coba lagi.' }, 502);
  }

  // Enforce shared caption limit (hashtags are suggestions; caption is the draft)
  if (normalized.caption.length > CAPTION_MAX_LENGTH) {
    normalized.caption = normalized.caption.slice(0, CAPTION_MAX_LENGTH).trim();
  }
  if (!normalized.caption) {
    return c.json({ error: 'Caption AI kosong. Coba lagi.' }, 502);
  }

  return c.json({
    caption: normalized.caption,
    hashtags: normalized.hashtags,
    meta: { provider: 'groq-compatible', model, draft: true },
  }, 200);
});
