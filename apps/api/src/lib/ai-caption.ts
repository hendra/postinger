import {
  CAPTION_MAX_LENGTH,
  TEMPLATE_HASHTAGS_MAX_LENGTH,
  TEMPLATE_TITLE_MAX_LENGTH,
} from '@jadwaloka/shared';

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

export type TemplateInput = {
  topic: string;
  language: CaptionLanguage;
  tone: CaptionTone;
  outputSize: CaptionOutputSize;
};

const DEFAULT_GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const DEFAULT_GROQ_MODEL = 'llama-3.1-8b-instant';

function lengthInstruction(outputSize: CaptionOutputSize): string {
  if (outputSize === 'short') return 'singkat (maks 280 karakter)';
  if (outputSize === 'long') return 'panjang tapi tetap dalam batas (maks 900 karakter)';
  return 'sedang (maks 500 karakter)';
}

function buildCaptionPrompt(input: CaptionInput) {
  const platformText = input.platforms.length > 0 ? input.platforms.join(', ') : 'umum';
  const lang = input.language === 'id' ? 'Bahasa Indonesia' : 'English';
  const length = lengthInstruction(input.outputSize);
  return {
    system: `Kamu adalah asisten penulis caption media sosial. Jawab HANYA dengan JSON valid tanpa markdown. Format: {"caption":"...","hashtags":["#tag1","#tag2"]}. Caption harus ${length}, bahasa ${lang}, nada ${input.tone}, relevan untuk platform: ${platformText}. Jangan sertakan klaim palsu, jangan menyebut data pribadi. Berikan maksimal 8 hashtag yang relevan.`,
    user: `Topik/konteks: ${input.topic}${input.keywords ? `\nKata kunci: ${input.keywords}` : ''}`,
  };
}

function buildTemplatePrompt(input: TemplateInput) {
  const lang = input.language === 'id' ? 'Bahasa Indonesia' : 'English';
  const length = lengthInstruction(input.outputSize);
  return {
    system: `Kamu adalah asisten pembuat template caption media sosial yang dapat dipakai berulang. Jawab HANYA dengan JSON valid tanpa markdown. Format: {"title":"...","caption":"...","hashtags":["#tag1","#tag2"]}. Judul template (title) harus singkat dan jelas (maks 60 karakter, maksimal mutlak ${TEMPLATE_TITLE_MAX_LENGTH} karakter). Caption harus ${length}, bahasa ${lang}, nada ${input.tone}, dan boleh memakai placeholder seperti [Nama Produk] atau [Promo] agar mudah dipakai ulang. Jangan sertakan klaim palsu atau data pribadi. Berikan maksimal 8 hashtag yang relevan.`,
    user: `Ide template: ${input.topic}`,
  };
}

function normalizeHashtags(raw: unknown): string[] {
  const hashtagsRaw = Array.isArray(raw) ? raw : [];
  const normalized = hashtagsRaw
    .filter((h: unknown) => typeof h === 'string')
    .map((h: string) => h.trim())
    .filter((h: string) => h.length > 0)
    .map((h: string) => (h.startsWith('#') ? h : `#${h.replace(/[^a-zA-Z0-9_]/g, '')}`))
    .filter((h: string) => h.length > 1);

  const unique: string[] = [];
  let totalLen = 0;
  for (const tag of normalized) {
    if (unique.includes(tag)) continue;
    const nextLen = totalLen === 0 ? tag.length : totalLen + 1 + tag.length;
    if (nextLen > TEMPLATE_HASHTAGS_MAX_LENGTH) break;
    unique.push(tag);
    totalLen = nextLen;
    if (unique.length >= 8) break;
  }
  return unique;
}

function normalizeCaptionResult(raw: unknown): { caption: string; hashtags: string[] } | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const caption = typeof obj.caption === 'string' ? obj.caption.trim() : '';
  if (!caption) return null;
  return { caption, hashtags: normalizeHashtags(obj.hashtags) };
}

function normalizeTemplateResult(raw: unknown): { title: string; caption: string; hashtags: string[] } | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, TEMPLATE_TITLE_MAX_LENGTH).trim() : '';
  const caption = typeof obj.caption === 'string' ? obj.caption.trim() : '';
  if (!title || !caption) return null;
  return { title, caption, hashtags: normalizeHashtags(obj.hashtags) };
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

export type TemplateGenerationResult =
  | { ok: true; title: string; caption: string; hashtags: string[]; model: string }
  | { ok: false; status: number; error: string; configured: boolean };

async function callGroqJson(
  env: CaptionGenerationEnv,
  prompt: { system: string; user: string },
): Promise<{ ok: true; parsed: unknown; model: string } | { ok: false; status: number; error: string; configured: boolean }> {
  const apiKey = env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    return { ok: false, status: 503, error: 'AI belum dikonfigurasi. Hubungi admin untuk mengatur GROQ_API_KEY.', configured: false };
  }
  const apiUrl = env.GROQ_API_URL?.trim() || DEFAULT_GROQ_URL;
  const model = env.GROQ_MODEL?.trim() || DEFAULT_GROQ_MODEL;
  const requestBody: Record<string, unknown> = {
    model,
    temperature: 0.7,
    max_tokens: 550,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: prompt.system },
      { role: 'user', content: prompt.user },
    ],
  };
  if (model.startsWith('openai/gpt-oss-')) {
    requestBody.reasoning_effort = 'low';
    requestBody.include_reasoning = false;
  }

  let providerRes: Response;
  try {
    providerRes = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(15000),
    });
  } catch (e: unknown) {
    const errName = e && typeof e === 'object' && 'name' in e ? String((e as { name: unknown }).name) : '';
    const msg = errName === 'TimeoutError' || errName === 'AbortError'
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

  try {
    return { ok: true, parsed: parseProviderJson(content), model };
  } catch {
    return { ok: false, status: 502, error: 'Respons AI tidak bisa dipahami. Coba lagi.', configured: true };
  }
}

export async function generateCaptionWithGroq(
  env: CaptionGenerationEnv,
  input: CaptionInput,
): Promise<CaptionGenerationResult> {
  const res = await callGroqJson(env, buildCaptionPrompt(input));
  if (!res.ok) return res;

  const normalized = normalizeCaptionResult(res.parsed);
  if (!normalized) {
    return { ok: false, status: 502, error: 'Respons AI tidak bisa dipahami. Coba lagi.', configured: true };
  }

  const caption = normalized.caption.length > CAPTION_MAX_LENGTH
    ? normalized.caption.slice(0, CAPTION_MAX_LENGTH).trim()
    : normalized.caption;
  if (!caption) {
    return { ok: false, status: 502, error: 'Caption AI kosong. Coba lagi.', configured: true };
  }

  return { ok: true, caption, hashtags: normalized.hashtags, model: res.model };
}

export async function generateTemplateWithGroq(
  env: CaptionGenerationEnv,
  input: TemplateInput,
): Promise<TemplateGenerationResult> {
  const res = await callGroqJson(env, buildTemplatePrompt(input));
  if (!res.ok) return res;

  const normalized = normalizeTemplateResult(res.parsed);
  if (!normalized) {
    return { ok: false, status: 502, error: 'Respons AI tidak bisa dipahami. Coba lagi.', configured: true };
  }

  const caption = normalized.caption.length > CAPTION_MAX_LENGTH
    ? normalized.caption.slice(0, CAPTION_MAX_LENGTH).trim()
    : normalized.caption;
  if (!caption) {
    return { ok: false, status: 502, error: 'Caption AI kosong. Coba lagi.', configured: true };
  }

  return {
    ok: true,
    title: normalized.title,
    caption,
    hashtags: normalized.hashtags,
    model: res.model,
  };
}
