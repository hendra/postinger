import { PostHog } from 'posthog-node/edge';
import { readServerObservabilityConfig, type ServerObservabilityConfig } from './config';
import { sanitizeContext, sanitizeErrorObject } from './sanitize';
import { StructuredLogger } from './logger';
import type { ErrorContext, LogContext, ObservabilityRuntime, ServerObservability } from './types';

const FLUSH_TIMEOUT_MS = 1500;

class NoopServerObservability implements ServerObservability {
  constructor(private readonly logger: StructuredLogger) {}
  captureException(_error: unknown, _context?: ErrorContext): void { /* noop */ }
  debug(message: string, context?: LogContext): void { this.logger.debug(message, context); }
  info(message: string, context?: LogContext): void { this.logger.info(message, context); }
  warn(message: string, context?: LogContext): void { this.logger.warn(message, context); }
  error(message: string, context?: LogContext): void { this.logger.error(message, context); }
  async flush(): Promise<void> { /* noop */ }
  withWaitUntil(_waitUntil: ((promise: Promise<unknown>) => void) | undefined): ServerObservability { return this; }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('observability_flush_timeout')), ms);
    promise.then((value) => { clearTimeout(timer); resolve(value); }, (err) => { clearTimeout(timer); reject(err); });
  });
}

class PostHogServerObservability implements ServerObservability {
  private client: PostHog | null = null;
  private readonly config: ServerObservabilityConfig;
  private readonly logger: StructuredLogger;
  private readonly runtime: ObservabilityRuntime;
  private readonly pending: Promise<void>[] = [];
  private waitUntilFn: ((promise: Promise<unknown>) => void) | undefined;
  private closed = false;

  constructor(config: ServerObservabilityConfig, logger: StructuredLogger) {
    this.config = config;
    this.logger = logger;
    this.runtime = { service: config.service, environment: config.environment, release: config.release };
  }

  private getClient(): PostHog {
    if (!this.client) {
      this.client = new PostHog(this.config.token!, {
        host: this.config.host,
        flushAt: 1,
        flushInterval: 0,
        disableGeoip: true,
      });
    }
    return this.client;
  }

  withWaitUntil(waitUntil: ((promise: Promise<unknown>) => void) | undefined): ServerObservability {
    this.waitUntilFn = waitUntil;
    return this;
  }

  captureException(error: unknown, context?: ErrorContext): void {
    try {
      const sanitizedError = sanitizeErrorObject(error);
      const properties = {
        ...sanitizeContext(context as unknown as Record<string, unknown>),
        service: context?.service ?? this.runtime.service,
        environment: context?.environment ?? this.runtime.environment,
        release: context?.release ?? this.runtime.release,
        $app_version: context?.release ?? this.runtime.release,
        $runtime: 'cloudflare-workers',
      };

      const distinctId = context?.workspaceId ?? context?.requestId ?? context?.correlationId ?? `service:${this.runtime.service}`;
      const capturePromise = Promise.resolve().then(() => {
        const clientAny = this.getClient() as unknown as { captureException?: (error: unknown, distinctId?: string, properties?: Record<string, unknown>) => void | Promise<void>; capture?: (args: Record<string, unknown>) => void | Promise<void> };
        if (typeof clientAny.captureException === 'function') {
          return clientAny.captureException(sanitizedErrorForSdk(sanitizedError), distinctId, properties);
        }
        // Fallback should be rare; keep minimal and avoid raw objects.
        if (typeof clientAny.capture === 'function') {
          return clientAny.capture({
            distinctId,
            event: '$exception',
            properties: {
              ...properties,
              $exception_message: sanitizedError.message,
              $exception_type: sanitizedError.name,
              $exception_stack_trace_raw: sanitizedError.stack,
            },
          });
        }
      }).then(() => undefined).catch((transportError) => {
        // Never report transport errors recursively.
        this.logger.warn('PostHog exception capture failed', {
          service: this.runtime.service,
          environment: this.runtime.environment,
          operation: 'posthog.capture_exception',
          errorCategory: 'provider_unavailable',
          extra: { reason: transportError instanceof Error ? transportError.message : String(transportError) },
        });
      });

      this.track(capturePromise);
    } catch (internalError) {
      this.logger.warn('PostHog exception capture skipped', {
        service: this.runtime.service,
        environment: this.runtime.environment,
        operation: 'posthog.capture_exception',
        extra: { reason: internalError instanceof Error ? internalError.message : String(internalError) },
      });
    }
  }

  debug(message: string, context?: LogContext): void { this.logger.debug(message, context); }
  info(message: string, context?: LogContext): void { this.logger.info(message, context); }
  warn(message: string, context?: LogContext): void { this.logger.warn(message, context); }
  error(message: string, context?: LogContext): void { this.logger.error(message, context); }

  async flush(): Promise<void> {
    if (this.closed) return;
    const pending = this.pending.splice(0, this.pending.length);
    if (!this.client && pending.length === 0) return;
    try {
      await withTimeout(Promise.allSettled(pending).then(() => undefined), FLUSH_TIMEOUT_MS);
    } catch {
      // bounded timeout
    }
    if (!this.client) return;
    try {
      const clientAny = this.client as unknown as { shutdown?: (shutdownTimeoutMs?: number) => Promise<void> };
      if (typeof clientAny.shutdown === 'function') {
        await withTimeout(clientAny.shutdown(FLUSH_TIMEOUT_MS), FLUSH_TIMEOUT_MS);
      }
      this.closed = true;
    } catch (err) {
      this.logger.warn('PostHog flush failed', {
        service: this.runtime.service,
        environment: this.runtime.environment,
        operation: 'posthog.flush',
        extra: { reason: err instanceof Error ? err.message : String(err) },
      });
    }
  }

  private track(promise: Promise<void>): void {
    this.pending.push(promise);
    if (this.waitUntilFn) {
      try {
        this.waitUntilFn(promise);
      } catch {
        // caller can flush manually
      }
    }
  }
}

function sanitizedErrorForSdk(err: { name: string; message: string; stack?: string; cause?: unknown }): Error {
  const e = new Error(err.message);
  e.name = err.name;
  if (err.stack) e.stack = err.stack;
  if (err.cause !== undefined) (e as Error & { cause?: unknown }).cause = err.cause;
  return e;
}

export function createServerObservability(
  env: Record<string, unknown>,
  defaults: { service: string; environment?: string; release?: string; minLogLevel?: 'debug' | 'info' | 'warn' | 'error' }
): ServerObservability {
  const config = readServerObservabilityConfig(env, defaults);
  const logger = new StructuredLogger({
    runtime: { service: config.service, environment: config.environment, release: config.release },
    minLevel: defaults.minLogLevel,
  });
  if (!config.enabled) return new NoopServerObservability(logger);
  return new PostHogServerObservability(config, logger);
}

export type { ServerObservability, ServerObservabilityConfig };
