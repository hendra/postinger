import { getBrowserObservability, initBrowserObservability } from '@jadwaloka/observability/browser';

export const observability = initBrowserObservability(
  import.meta.env as unknown as Record<string, unknown>,
  {
    service: 'jadwaloka-admin',
    environment: (import.meta.env.VITE_POSTHOG_ENVIRONMENT as string | undefined) || import.meta.env.MODE,
    release: import.meta.env.VITE_POSTHOG_RELEASE as string | undefined,
  }
);

let handlersInstalled = false;

export function installGlobalErrorHandlers(): void {
  if (handlersInstalled || typeof window === 'undefined') return;
  handlersInstalled = true;

  window.addEventListener('error', (event) => {
    const error = event.error ?? new Error(event.message || 'Unhandled window error');
    getBrowserObservability().captureException(error, {
      service: 'jadwaloka-admin',
      operation: 'window.error',
      route: window.location.pathname,
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason instanceof Error ? event.reason : new Error(String(event.reason ?? 'Unhandled promise rejection'));
    getBrowserObservability().captureException(reason, {
      service: 'jadwaloka-admin',
      operation: 'window.unhandledrejection',
      route: window.location.pathname,
    });
  });
}
