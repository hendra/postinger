import type { ErrorCategory } from './types';
import { redactString } from './sanitize';

export interface NormalizedProviderError {
  message: string;
  httpStatus?: number;
  providerErrorCode?: string;
  providerErrorSubcode?: string;
  providerErrorType?: string;
  providerTraceId?: string;
  providerRequestId?: string;
  category: ErrorCategory;
  retryable: boolean;
}

const SAFE_CODE = /^[A-Za-z0-9_.:-]{1,100}$/;

function safeCode(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  const str = String(value).trim();
  if (!str) return undefined;
  return SAFE_CODE.test(str) ? str : redactString(str, 100);
}

function safeMessage(value: unknown, maxLength = 300): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  if (!trimmed) return undefined;
  return redactString(trimmed, maxLength);
}

export function classifyProviderError(input: {
  httpStatus?: number;
  code?: string;
  subcode?: string;
  type?: string;
  message?: string;
}): ErrorCategory {
  const status = input.httpStatus;
  const code = (input.code ?? '').toLowerCase();
  const subcode = (input.subcode ?? '').toLowerCase();
  const type = (input.type ?? '').toLowerCase();
  const message = (input.message ?? '').toLowerCase();

  if (status === 408 || code.includes('timeout') || message.includes('timeout') || message.includes('timed out')) return 'timeout';
  if (status === 429 || code.includes('rate') || code.includes('throttl') || message.includes('rate limit') || message.includes('too many')) return 'rate_limit';
  if (code.includes('quota') || message.includes('quota')) return 'quota_exceeded';
  if (status === 401 || status === 403 || type.includes('oauth') || code.includes('oauth') || code.includes('auth') || code === '190' || subcode === '463' || message.includes('token') && (message.includes('expired') || message.includes('invalid') || message.includes('revoked'))) {
    if (status === 403 && !message.includes('token') && !type.includes('oauth') && !code.includes('auth')) return 'authorization';
    return 'authentication';
  }
  if (status === 400 || status === 404 || status === 409 || status === 422) {
    if (message.includes('permission') || code.includes('permission')) return 'authorization';
    if (message.includes('media') || message.includes('video') || message.includes('image') || message.includes('container')) return 'media_processing';
    return 'validation';
  }
  if (status !== undefined && status >= 500) return 'provider_unavailable';
  if (message.includes('network') || message.includes('fetch') || message.includes('connection')) return 'network';
  if (message.includes('process') || message.includes('container')) return 'media_processing';
  return 'unknown';
}

export function normalizeMetaError(body: unknown, httpStatus?: number): NormalizedProviderError {
  const err = (body as any)?.error ?? {};
  const code = safeCode(err.code);
  const subcode = safeCode(err.error_subcode);
  const type = safeCode(err.type);
  const traceId = safeCode(err.fbtrace_id);
  const providerMessage = safeMessage(err.error_user_msg) ?? safeMessage(err.message);
  const category = classifyProviderError({ httpStatus, code, subcode, type, message: providerMessage });
  const retryable = [4, 17, 32, 613].includes(Number(err.code)) || (httpStatus ?? 0) === 429 || (httpStatus ?? 0) >= 500;
  return {
    message: providerMessage ?? `Meta API request failed${httpStatus ? ` (HTTP ${httpStatus})` : ''}`,
    httpStatus,
    providerErrorCode: code,
    providerErrorSubcode: subcode,
    providerErrorType: type,
    providerTraceId: traceId,
    category,
    retryable,
  };
}

export function normalizeGoogleError(body: unknown, httpStatus?: number): NormalizedProviderError {
  const err = (body as any)?.error ?? {};
  const first = Array.isArray(err.errors) ? err.errors[0] : undefined;
  const code = safeCode(first?.reason ?? err.status ?? err.code);
  const providerMessage = safeMessage(first?.message) ?? safeMessage(err.message);
  const category = classifyProviderError({ httpStatus, code, message: providerMessage });
  const retryable = (httpStatus ?? 0) === 429 || (httpStatus ?? 0) >= 500;
  return {
    message: providerMessage ?? `Google API request failed${httpStatus ? ` (HTTP ${httpStatus})` : ''}`,
    httpStatus,
    providerErrorCode: code,
    providerErrorType: safeCode(err.status),
    category,
    retryable,
  };
}

export function normalizeTikTokError(body: unknown, httpStatus?: number): NormalizedProviderError {
  const err = (body as any)?.error ?? {};
  const data = (body as any)?.data ?? {};
  const code = safeCode(err.code ?? data.error_code ?? data.fail_reason);
  const providerMessage = safeMessage(err.message) ?? safeMessage(data.error_message) ?? safeMessage(data.fail_reason);
  const traceId = safeCode(err.log_id ?? (body as any)?.log_id);
  const category = classifyProviderError({ httpStatus, code, message: providerMessage });
  const retryable = ['rate_limit_exceeded', 'internal_error'].includes(String(code ?? '')) || (httpStatus ?? 0) === 429 || (httpStatus ?? 0) >= 500;
  return {
    message: providerMessage ?? `TikTok API request failed${httpStatus ? ` (HTTP ${httpStatus})` : ''}`,
    httpStatus,
    providerErrorCode: code,
    providerTraceId: traceId,
    category,
    retryable,
  };
}

export function normalizeThreadsError(body: unknown, httpStatus?: number): NormalizedProviderError {
  // Threads uses Graph-style errors.
  return normalizeMetaError(body, httpStatus);
}

export function normalizePinterestError(body: unknown, httpStatus?: number): NormalizedProviderError {
  const code = safeCode((body as any)?.code ?? (body as any)?.error_code ?? (body as any)?.status);
  const providerMessage = safeMessage((body as any)?.message) ?? safeMessage((body as any)?.error_description) ?? safeMessage((body as any)?.error);
  const category = classifyProviderError({ httpStatus, code, message: providerMessage });
  const retryable = (httpStatus ?? 0) === 429 || (httpStatus ?? 0) >= 500;
  return {
    message: providerMessage ?? `Pinterest API request failed${httpStatus ? ` (HTTP ${httpStatus})` : ''}`,
    httpStatus,
    providerErrorCode: code,
    category,
    retryable,
  };
}

export function formatProviderDiagnostic(input: {
  platform: string;
  operation: string;
  httpStatus?: number;
  code?: string;
  subcode?: string;
  type?: string;
  traceId?: string;
  category?: ErrorCategory;
  message: string;
}): string {
  const parts = [input.message];
  const meta: string[] = [];
  if (input.httpStatus !== undefined) meta.push(`http=${input.httpStatus}`);
  if (input.code) meta.push(`code=${input.code}`);
  if (input.subcode) meta.push(`subcode=${input.subcode}`);
  if (input.type) meta.push(`type=${input.type}`);
  if (input.traceId) meta.push(`trace=${input.traceId}`);
  if (input.category) meta.push(`category=${input.category}`);
  if (meta.length > 0) parts.push(`[${meta.join(' ')}]`);
  return redactString(parts.join(' '), 500);
}
