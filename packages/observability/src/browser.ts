import posthog from 'posthog-js';
import { readBrowserObservabilityConfig } from './config';
import { sanitizeContext, sanitizeErrorObject, redactString, sanitizeValue } from './sanitize';
import type { BrowserObservability, ErrorContext, LogContext } from './types';

const APPROVED_EVENTS = new Set(['$exception']);

function sanitizeProperties(properties: Record<string, unknown> | undefined): Record<string, unknown> {
  const sanitized = sanitizeContext(properties);
  // Keep only allowlisted context keys; drop SDK-added noise.
  return sanitized;
}

class NoopBrowserObservability implements BrowserObservability {
  readonly enabled = false;
  captureException(_error: unknown, _context?: ErrorContext): void { /* noop */ }
  debug(_message: string, _context?: LogContext): void { /* noop */ }
  info(_message: string, _context?: LogContext): void { /* noop */ }
  warn(_message: string, _context?: LogContext): void { /* noop */ }
  error(_message: string, _context?: LogContext): void { /* noop */ }
}

class PostHogBrowserObservability implements BrowserObservability {
  readonly enabled = true;
  private readonly service: string;
  private readonly environment: string;
  private readonly release?: string;

  constructor(opts: { service: string; environment: string; release?: string }) {
    this.service = opts.service;
    this.environment = opts.environment;
    this.release = opts.release;
  }

  captureException(error: unknown, context?: ErrorContext): void {
    try {
      const sanitized = sanitizeErrorObject(error);
      const properties = {
        ...sanitizeProperties(context as unknown as Record<string, unknown>),
        service: context?.service ?? this.service,
        environment: context?.environment ?? this.environment,
        release: context?.release ?? this.release,
      };
      const ph = posthog as unknown as { captureException?: (error: unknown, properties?: Record<string, unknown>) => void; capture?: (event: string, properties?: Record<string, unknown>) => void };
      if (typeof ph.captureException === 'function') {
        ph.captureException(sanitizedErrorForSdk(sanitized), properties);
        return;
      }
      if (typeof ph.capture === 'function') {
        ph.capture('$exception', {
          ...properties,
          $exception_message: sanitized.message,
          $exception_type: sanitized.name,
          $exception_stack_trace_raw: sanitized.stack,
        });
      }
    } catch {
      // never break the app
    }
  }

  debug(_message: string, _context?: LogContext): void { /* no-op: avoid exporting logs */ }
  info(_message: string, _context?: LogContext): void { /* no-op */ }
  warn(_message: string, _context?: LogContext): void { /* no-op */ }
  error(_message: string, _context?: LogContext): void { /* no-op */ }
}

function sanitizedErrorForSdk(err: { name: string; message: string; stack?: string; cause?: unknown }): Error {
  const e = new Error(err.message);
  e.name = err.name;
  if (err.stack) e.stack = err.stack;
  return e;
}

let singleton: BrowserObservability | null = null;

export function initBrowserObservability(
  env: Record<string, unknown>,
  defaults: { service: string; environment?: string; release?: string }
): BrowserObservability {
  if (singleton) return singleton;
  const config = readBrowserObservabilityConfig(env, defaults);
  if (!config.enabled) {
    singleton = new NoopBrowserObservability();
    return singleton;
  }

  try {
    posthog.init(config.token!, {
      api_host: config.host,
      capture_pageview: false,
      capture_pageleave: false,
      autocapture: false,
      disable_session_recording: true,
      disable_surveys: true,
      disable_surveys_automatic_display: true,
      person_profiles: 'never',
      persistence: 'memory',
      save_referrer: false,
      save_campaign_params: false,
      capture_heatmaps: false,
      capture_dead_clicks: false,
      capture_performance: false,
      enable_recording_console_log: false,
      disable_external_dependency_loading: true,
      advanced_disable_flags: true,
      // Keep only approved exception events and sanitize properties.
      before_send: (event: any) => {
        if (!event || typeof event !== 'object') return null;
        if (!APPROVED_EVENTS.has(String(event.event))) return null;
        const props = (event.properties && typeof event.properties === 'object') ? event.properties : {};
        const sanitized: Record<string, unknown> = sanitizeContext(props as Record<string, unknown>);
        // Preserve required PostHog exception keys if present, but sanitize strings.
        for (const key of Object.keys(props)) {
          if (key.startsWith('$exception')) {
            sanitized[key] = sanitizeValue((props as any)[key], 0, key);
          }
        }
        if (config.release) sanitized.$app_version = config.release;
        sanitized.service = sanitized.service ?? config.service;
        sanitized.environment = sanitized.environment ?? config.environment;
        event.properties = sanitized;
        return event;
      },
    } as any);
    singleton = new PostHogBrowserObservability({ service: config.service, environment: config.environment, release: config.release });
    return singleton;
  } catch {
    singleton = new NoopBrowserObservability();
    return singleton;
  }
}

export function getBrowserObservability(): BrowserObservability {
  return singleton ?? new NoopBrowserObservability();
}

export function resetBrowserObservabilityForTests(): void {
  singleton = null;
  try {
    const ph = posthog as unknown as { reset?: () => void };
    ph.reset?.();
  } catch {
    // ignore
  }
}
