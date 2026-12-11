import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

export type ProblemCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'RATE_LIMIT_EXCEEDED'
  | 'IDEMPOTENCY_CONFLICT'
  | 'IDEMPOTENCY_MISMATCH'
  | 'QUOTA_EXCEEDED'
  | 'INVALID_STATE'
  | 'PLATFORM_UNAVAILABLE'
  | 'PUBLISHING_CONSENT_REQUIRED'
  | 'PUBLISHING_CONSENT_INVALID'
  | 'INTERNAL_ERROR';

export interface ProblemErrorItem {
  field?: string;
  message: string;
  code?: string;
}

export interface ProblemResponseOptions {
  status: number;
  code: ProblemCode;
  title: string;
  detail: string;
  errors?: ProblemErrorItem[];
}

const PROBLEM_TYPE_BASE = 'https://api.postinger.id/problems';

const PROBLEM_TYPE_SLUGS: Record<ProblemCode, string> = {
  VALIDATION_ERROR: 'validation-error',
  UNAUTHORIZED: 'unauthorized',
  FORBIDDEN: 'forbidden',
  NOT_FOUND: 'not-found',
  RATE_LIMIT_EXCEEDED: 'rate-limit-exceeded',
  IDEMPOTENCY_CONFLICT: 'idempotency-conflict',
  IDEMPOTENCY_MISMATCH: 'idempotency-mismatch',
  QUOTA_EXCEEDED: 'quota-exceeded',
  INVALID_STATE: 'invalid-state',
  PLATFORM_UNAVAILABLE: 'platform-unavailable',
  PUBLISHING_CONSENT_REQUIRED: 'publishing-consent-required',
  PUBLISHING_CONSENT_INVALID: 'publishing-consent-invalid',
  INTERNAL_ERROR: 'internal-error',
};

/**
 * Builds an RFC 9457 `application/problem+json` error response while preserving
 * any response headers already set on the Hono context.
 */
export function problemResponse(c: Context, opts: ProblemResponseOptions): Response {
  const payload: {
    type: string;
    title: string;
    status: number;
    detail: string;
    instance: string;
    code: ProblemCode;
    errors?: ProblemErrorItem[];
  } = {
    type: `${PROBLEM_TYPE_BASE}/${PROBLEM_TYPE_SLUGS[opts.code]}`,
    title: opts.title,
    status: opts.status,
    detail: opts.detail,
    instance: c.req.path,
    code: opts.code,
  };

  if (opts.errors && opts.errors.length > 0) {
    payload.errors = opts.errors;
  }

  return c.newResponse(JSON.stringify(payload), opts.status as ContentfulStatusCode, {
    'Content-Type': 'application/problem+json',
  });
}
