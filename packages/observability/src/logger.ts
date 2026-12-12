import { sanitizeValue, redactString } from './sanitize';
import type { LogContext, LogLevel, ObservabilityRuntime } from './types';

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export interface LoggerOptions {
  runtime: ObservabilityRuntime;
  minLevel?: LogLevel;
}

export class StructuredLogger {
  private readonly runtime: ObservabilityRuntime;
  private readonly minLevel: number;

  constructor(options: LoggerOptions) {
    this.runtime = options.runtime;
    this.minLevel = LEVEL_ORDER[options.minLevel ?? 'debug'];
  }

  debug(message: string, context?: LogContext): void { this.log('debug', message, context); }
  info(message: string, context?: LogContext): void { this.log('info', message, context); }
  warn(message: string, context?: LogContext): void { this.log('warn', message, context); }
  error(message: string, context?: LogContext): void { this.log('error', message, context); }

  log(level: LogLevel, message: string, context?: LogContext): void {
    if (LEVEL_ORDER[level] < this.minLevel) return;
    const payload: Record<string, unknown> = {
      level,
      service: this.runtime.service,
      environment: this.runtime.environment,
      release: this.runtime.release,
      message: redactString(message, 1000),
      timestamp: new Date().toISOString(),
    };
    if (context) {
      for (const [key, value] of Object.entries(context)) {
        if (value === undefined) continue;
        payload[key] = sanitizeValue(value, 0, key);
      }
    }
    const line = JSON.stringify(payload);
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.log(line);
  }
}
