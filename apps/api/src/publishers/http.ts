import { PublisherError } from './types';

export async function readJson(res: Response): Promise<any> {
  const text = await res.text();
  try { return JSON.parse(text); } catch { return { raw: text }; }
}

export function classifyStatus(status: number, body: any, platform: string): PublisherError {
  const retryAfter = undefined;
  if (platform === 'youtube') {
    const reason = body?.error?.errors?.[0]?.reason ?? body?.error?.code;
    if (reason === 'quotaExceeded' || reason === 403 && String(body?.error?.message ?? '').includes('quota')) {
      // handled separately by caller, but classify
    }
  }
  if (platform === 'meta' || platform === 'facebook' || platform === 'instagram') {
    const code = body?.error?.code;
    if ([4, 17, 32, 613].includes(Number(code))) {
      return new PublisherError('Meta transient error', { retryable: true, status, code: String(code) });
    }
  }
  if (platform === 'tiktok') {
    const code = body?.error?.code ?? body?.data?.error_code;
    if (code === 'rate_limit_exceeded' || code === 'internal_error') {
      return new PublisherError('TikTok retryable error', { retryable: true, status, code: String(code) });
    }
  }
  if (status === 429 || status >= 500) return new PublisherError('Retryable provider error', { retryable: true, status });
  if (status >= 400) return new PublisherError('Provider error', { retryable: false, status });
  return new PublisherError('Unknown provider error', { retryable: true, status });
}
