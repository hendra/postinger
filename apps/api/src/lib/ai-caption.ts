import { CAPTION_MAX_LENGTH } from '@postinger/shared';

export type CaptionTone = 'santai' | 'profesional' | 'promosi' | 'informatif';
export type CaptionLanguage = 'id' | 'en';
export type CaptionOutputSize = 'short' | 'medium' | 'long';

export type CaptionInput = {
  topic: string;
  language: CaptionLanguage;
  tone: CaptionTone;
  platforms: string[];
  keywords: string;
  outputSize: CaptionOutputSize;
};

const DEFAULT_GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const DEFAULT_GROQ_MODEL = 'llama-3.1-8b-instant';

function buildPrompt(input: CaptionInput) {
  const platformText = input.platforms.length > 0 ? input.platforms.join(', ') : 'umum';
  const lang = input.language === 'id' ? 'Bahasa Indonesia' : 'English';
  const length = input.outputSize === 'short'
    ? 'singkat (maks 280 karakter)'
    : input.outputSize === 'long'
      ? 'panjang tapi tetap dalam batas (maks 900 karakter)'
      : 'sedang (maks 500 karakter)';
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
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  return JSON.parse(cleaned);
}

export type CaptionGenerationEnv = {
  GROQ_API_KEY?: string;
  GROQ_API_URL?: string;
  GROQ_MODEL?: string;
};

export type CaptionGenerationResult =
  | { ok: true; caption: string; hashtags: string[]; model: string }
  | { ok: false; status: number; error: string; configured: boolean };

export async function generateCaptionWithGroq(
  env: CaptionGenerationEnv,
  input: CaptionInput,
): Promise<CaptionGenerationResult> {
  const apiKey = env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    return { ok: false, status: 503, error: 'AI belum dikonfigurasi. Hubungi admin untuk mengatur GROQ_API_KEY.', configured: false };
  }
  const apiUrl = (env.GROQ_API_URL?.trim() || DEFAULT_GROQ_URL);
  const model = (env.GROQ_MODEL?.trim() || DEFAULT_GROQ_MODEL);
  const prompt = buildPrompt(input);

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
    return { ok: false, status: 502, error: msg, configured: true };
  }

  if (!providerRes.ok) {
    if (providerRes.status === 429) return { ok: false, status: 429, error: 'Batas penggunaan AI tercapai. Coba lagi nanti.', configured: true };
    if (providerRes.status === 401 || providerRes.status === 403) return { ok: false, status: 502, error: 'Konfigurasi AI tidak valid. Hubungi admin.', configured: true };
    return { ok: false, status: 502, error: 'Gagal menghasilkan caption AI. Coba lagi.', configured: true };
  }

  let json: any;
  try {
    json = await providerRes.json();
  } catch {
    return { ok: false, status: 502, error: 'Respons AI tidak valid. Coba lagi.', configured: true };
  }

  const content = json?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    return { ok: false, status: 502, error: 'Respons AI kosong. Coba lagi.', configured: true };
  }

  let normalized: { caption: string; hashtags: string[] } | null = null;
  try {
    normalized = normalizeResult(parseProviderJson(content));
  } catch {
    normalized = null;
  }
  if (!normalized) {
    return { ok: false, status: 502, error: 'Respons AI tidak bisa dipahami. Coba lagi.', configured: true };
  }

  if (normalized.caption.length > CAPTION_MAX_LENGTH) {
    normalized.caption = normalized.caption.slice(0, CAPTION_MAX_LENGTH).trim();
  }
  if (!normalized.caption) {
    return { ok: false, status: 502, error: 'Caption AI kosong. Coba lagi.', configured: true };
  }

  return { ok: true, caption: normalized.caption, hashtags: normalized.hashtags, model };
}
