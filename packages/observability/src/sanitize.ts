const REDACTED = '[REDACTED]';
const MAX_STRING_LENGTH = 1000;
const MAX_DEPTH = 4;
const MAX_OBJECT_KEYS = 40;
const MAX_ARRAY_ITEMS = 20;

const SENSITIVE_KEY_PATTERN = /(^|_)(password|passwd|secret|token|api[_-]?key|authorization|cookie|set-cookie|jwt|signature|credential|private[_-]?key|access[_-]?key|refresh[_-]?key|client[_-]?secret|server[_-]?key|service[_-]?role|database[_-]?url|connection[_-]?string|session|bearer)(_|$)/i;

const SENSITIVE_STRING_PATTERNS: RegExp[] = [
  /Bearer\s+[A-Za-z0-9._\-~+/]+=*/gi,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, // JWT-like
  /\b(?:sk|rk|pk|sbp|whsec|xox[baprs])_[A-Za-z0-9_\-]{8,}\b/g,
  /\bAIza[0-9A-Za-z\-_]{20,}\b/g,
  /\b(?:postgres(?:ql)?|mysql|mongodb|redis):\/\/[^\s"'`]+/gi,
  /((?:[?&])(code|state|token|access_token|refresh_token|id_token|client_secret|api_key|authorization|signature|sig|password|secret)=)[^&\s"'`]+/gi,
  /((?:^|[\s"'`])(token|access_token|refresh_token|id_token|client_secret|api_key|authorization|password|secret)=)[^&\s"'`]+/gi,
];

export function redactString(value: string, maxLength = MAX_STRING_LENGTH): string {
  let out = value;
  for (const pattern of SENSITIVE_STRING_PATTERNS) {
    out = out.replace(pattern, (_m, prefix?: string) => (prefix ? `${prefix}${REDACTED}` : REDACTED));
  }
  out = out.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  if (out.length > maxLength) {
    return `${out.slice(0, maxLength)}…[truncated]`;
  }
  return out;
}

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_PATTERN.test(key);
}

export function sanitizeValue(value: unknown, depth = 0, keyHint?: string): unknown {
  if (keyHint && isSensitiveKey(keyHint)) return REDACTED;
  if (value == null) return value;
  if (typeof value === 'string') return redactString(value);
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  if (typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Error) return sanitizeErrorObject(value, depth);
  if (depth >= MAX_DEPTH) return '[Truncated]';

  if (Array.isArray(value)) {
    return value.slice(0, MAX_ARRAY_ITEMS).map((item) => sanitizeValue(item, depth + 1));
  }

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    const entries = Object.entries(value as Record<string, unknown>).slice(0, MAX_OBJECT_KEYS);
    for (const [key, inner] of entries) {
      if (isSensitiveKey(key)) {
        out[key] = REDACTED;
        continue;
      }
      out[key] = sanitizeValue(inner, depth + 1, key);
    }
    return out;
  }

  return redactString(String(value));
}

export interface SanitizedError {
  name: string;
  message: string;
  stack?: string;
  cause?: unknown;
}

export function sanitizeErrorObject(error: unknown, depth = 0): SanitizedError {
  if (error instanceof Error) {
    const sanitized: SanitizedError = {
      name: redactString(error.name || 'Error', 120),
      message: redactString(error.message || 'Unknown error', MAX_STRING_LENGTH),
    };
    if (typeof error.stack === 'string' && error.stack.trim()) {
      sanitized.stack = redactString(error.stack, 8000);
    }
    const cause = (error as Error & { cause?: unknown }).cause;
    if (cause !== undefined && depth < MAX_DEPTH) {
      sanitized.cause = sanitizeValue(cause, depth + 1, 'cause');
    }
    return sanitized;
  }

  if (typeof error === 'string') {
    return { name: 'Error', message: redactString(error) };
  }

  if (error && typeof error === 'object') {
    const obj = error as Record<string, unknown>;
    const message = typeof obj.message === 'string' ? obj.message : 'Unknown error';
    const name = typeof obj.name === 'string' ? obj.name : 'Error';
    return {
      name: redactString(name, 120),
      message: redactString(message, MAX_STRING_LENGTH),
      stack: typeof obj.stack === 'string' ? redactString(obj.stack, 8000) : undefined,
    };
  }

  return { name: 'Error', message: 'Unknown error' };
}

const ALLOWED_CONTEXT_KEYS = new Set([
  'service', 'environment', 'release', 'requestId', 'correlationId', 'operation', 'route', 'method',
  'httpStatus', 'platform', 'providerErrorCode', 'providerErrorSubcode', 'providerErrorType',
  'providerTraceId', 'providerRequestId', 'errorCategory', 'retryable', 'attempt', 'durationMs',
  'workspaceId', 'postId', 'postTargetId', 'publishAttemptId', 'socialAccountId', 'jobType',
  'queueName', 'webhookProvider', 'billingEventId', 'extra',
]);

export function sanitizeContext(context: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!context) return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(context)) {
    if (!ALLOWED_CONTEXT_KEYS.has(key)) continue;
    if (value === undefined) continue;
    if (key === 'extra') {
      const sanitizedExtra = sanitizeValue(value, 0, 'extra');
      if (sanitizedExtra && typeof sanitizedExtra === 'object' && !Array.isArray(sanitizedExtra)) {
        out.extra = sanitizedExtra;
      }
      continue;
    }
    out[key] = sanitizeValue(value, 0, key);
  }
  return out;
}
