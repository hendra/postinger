export interface ServerObservabilityConfig {
  enabled: boolean;
  token?: string;
  host?: string;
  environment: string;
  release?: string;
  service: string;
}

export interface BrowserObservabilityConfig {
  enabled: boolean;
  token?: string;
  host?: string;
  environment: string;
  release?: string;
  service: string;
}

const TRUSTED_POSTHOG_HOST_SUFFIXES = ['.i.posthog.com', '.posthog.com'];

export function isTrustedPostHogHost(host: string): boolean {
  try {
    const url = new URL(host);
    if (url.protocol !== 'https:') return false;
    const hostname = url.hostname.toLowerCase();
    return TRUSTED_POSTHOG_HOST_SUFFIXES.some((suffix) => hostname === suffix.slice(1) || hostname.endsWith(suffix));
  } catch {
    return false;
  }
}

function normalizeOptional(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function normalizeBoolean(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'string') return false;
  const normalized = value.trim().toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'on';
}

export function readServerObservabilityConfig(
  env: Record<string, unknown>,
  defaults: { service: string; environment?: string; release?: string }
): ServerObservabilityConfig {
  const enabled = normalizeBoolean(env.POSTHOG_ENABLED);
  const token = normalizeOptional(env.POSTHOG_PROJECT_TOKEN);
  const host = normalizeOptional(env.POSTHOG_HOST);
  const environment = normalizeOptional(env.POSTHOG_ENVIRONMENT) ?? defaults.environment ?? 'unknown';
  const release = normalizeOptional(env.POSTHOG_RELEASE) ?? defaults.release;

  const valid = enabled && !!token && !!host && isTrustedPostHogHost(host);
  return {
    enabled: valid,
    token: valid ? token : undefined,
    host: valid ? host : undefined,
    environment,
    release,
    service: defaults.service,
  };
}

export function readBrowserObservabilityConfig(
  env: Record<string, unknown>,
  defaults: { service: string; environment?: string; release?: string }
): BrowserObservabilityConfig {
  const enabled = normalizeBoolean(env.VITE_POSTHOG_ENABLED);
  const token = normalizeOptional(env.VITE_POSTHOG_PROJECT_TOKEN);
  const host = normalizeOptional(env.VITE_POSTHOG_HOST);
  const environment = normalizeOptional(env.VITE_POSTHOG_ENVIRONMENT) ?? defaults.environment ?? 'unknown';
  const release = normalizeOptional(env.VITE_POSTHOG_RELEASE) ?? defaults.release;

  const valid = enabled && !!token && !!host && isTrustedPostHogHost(host);
  return {
    enabled: valid,
    token: valid ? token : undefined,
    host: valid ? host : undefined,
    environment,
    release,
    service: defaults.service,
  };
}
