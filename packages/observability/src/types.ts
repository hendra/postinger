export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type ErrorCategory =
  | 'authentication'
  | 'authorization'
  | 'validation'
  | 'rate_limit'
  | 'quota_exceeded'
  | 'media_processing'
  | 'network'
  | 'timeout'
  | 'provider_unavailable'
  | 'unknown';

export interface ErrorContext {
  service?: string;
  environment?: string;
  release?: string;
  requestId?: string;
  correlationId?: string;
  operation?: string;
  route?: string;
  method?: string;
  httpStatus?: number;
  platform?: string;
  providerErrorCode?: string;
  providerErrorSubcode?: string;
  providerErrorType?: string;
  providerTraceId?: string;
  providerRequestId?: string;
  errorCategory?: ErrorCategory;
  retryable?: boolean;
  attempt?: number;
  durationMs?: number;
  workspaceId?: string;
  postId?: string;
  postTargetId?: string;
  publishAttemptId?: string;
  socialAccountId?: string;
  jobType?: string;
  queueName?: string;
  webhookProvider?: string;
  billingEventId?: string;
  // Safe, allowlisted extra diagnostics. Values are sanitized before sending.
  extra?: Record<string, unknown>;
}

export interface LogContext {
  service?: string;
  environment?: string;
  release?: string;
  requestId?: string;
  correlationId?: string;
  operation?: string;
  route?: string;
  method?: string;
  httpStatus?: number;
  platform?: string;
  providerErrorCode?: string;
  providerErrorSubcode?: string;
  providerTraceId?: string;
  retryAttempt?: number;
  retryable?: boolean;
  durationMs?: number;
  errorCategory?: ErrorCategory;
  [key: string]: unknown;
}

export interface Observability {
  captureException(error: unknown, context?: ErrorContext): void;
  debug(message: string, context?: LogContext): void;
  info(message: string, context?: LogContext): void;
  warn(message: string, context?: LogContext): void;
  error(message: string, context?: LogContext): void;
}

export interface ObservabilityRuntime {
  service: string;
  environment: string;
  release?: string;
}

export interface ServerObservability extends Observability {
  /** Flush pending telemetry. Safe to call multiple times. */
  flush(): Promise<void>;
  /** Bind to Cloudflare waitUntil when available. */
  withWaitUntil(waitUntil: ((promise: Promise<unknown>) => void) | undefined): ServerObservability;
}

export interface BrowserObservability extends Observability {
  readonly enabled: boolean;
}
