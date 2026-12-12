import { useCallback, useEffect, useState } from 'preact/hooks';

const DISMISS_KEY = 'jadwaloka_pwa_install_dismissed_at';
const DISMISS_TTL_MS = 7 * 24 * 60 * 60 * 1000;

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export type PwaState = {
  isOnline: boolean;
  isStandalone: boolean;
  canInstall: boolean;
  isIosInstallable: boolean;
  updateAvailable: boolean;
  promptInstall: () => Promise<void>;
  dismissInstall: () => void;
  applyUpdate: () => void;
};

export function shouldShowInstallBanner(opts: {
  isStandalone: boolean;
  hasDeferredPrompt: boolean;
  isIosSafari: boolean;
  dismissedAt: number | null;
  now?: number;
}): boolean {
  if (opts.isStandalone) return false;
  if (!opts.hasDeferredPrompt && !opts.isIosSafari) return false;
  const now = opts.now ?? Date.now();
  if (opts.dismissedAt !== null && now - opts.dismissedAt < DISMISS_TTL_MS) {
    return false;
  }
  return true;
}

export function shouldReloadOnControllerChange(opts: {
  hadController: boolean;
  updateRequested: boolean;
}): boolean {
  return opts.hadController && opts.updateRequested;
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function detectIosSafari(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  const isIos = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isSafari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
  return isIos && isSafari;
}

function readDismissedAt(): number | null {
  try {
    const raw = localStorage.getItem(DISMISS_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

let waitingWorker: ServiceWorker | null = null;
let updateRequested = false;
let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
const updateListeners = new Set<(available: boolean) => void>();
const installPromptListeners = new Set<(prompt: BeforeInstallPromptEvent | null) => void>();

function notifyUpdateListeners(available: boolean) {
  for (const listener of updateListeners) {
    listener(available);
  }
}

function notifyInstallPromptListeners(prompt: BeforeInstallPromptEvent | null) {
  for (const listener of installPromptListeners) {
    listener(prompt);
  }
}

/**
 * Registers `/sw.js` in production, captures early `beforeinstallprompt` events,
 * and listens for waiting updates without auto-reloading active sessions.
 */
export function initPwaServiceWorker(): void {
  if (typeof window === 'undefined') return;

  window.addEventListener('beforeinstallprompt', (event: Event) => {
    event.preventDefault();
    deferredInstallPrompt = event as BeforeInstallPromptEvent;
    notifyInstallPromptListeners(deferredInstallPrompt);
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    notifyInstallPromptListeners(null);
  });

  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;

  const hadController = Boolean(navigator.serviceWorker.controller);

  window.addEventListener('load', () => {
    void navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((registration) => {
        if (registration.waiting) {
          waitingWorker = registration.waiting;
          notifyUpdateListeners(true);
        }

        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              waitingWorker = registration.waiting ?? installing;
              notifyUpdateListeners(true);
            }
          });
        });
      })
      .catch(() => {
        // Ignore SW registration failures on restricted contexts.
      });
  });

  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!shouldReloadOnControllerChange({ hadController, updateRequested })) {
      waitingWorker = null;
      notifyUpdateListeners(false);
      return;
    }
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });
}

export function usePwaState(): PwaState {
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [isStandalone, setIsStandalone] = useState(detectStandalone);
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(() => deferredInstallPrompt);
  const [dismissedAt, setDismissedAt] = useState<number | null>(readDismissedAt);
  const [updateAvailable, setUpdateAvailable] = useState(() => waitingWorker !== null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    const onInstalled = () => {
      deferredInstallPrompt = null;
      setDeferredPrompt(null);
      setIsStandalone(true);
    };

    const mediaQuery = window.matchMedia?.('(display-mode: standalone)');
    const onDisplayChange = () => setIsStandalone(detectStandalone());

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('appinstalled', onInstalled);
    mediaQuery?.addEventListener?.('change', onDisplayChange);

    const onUpdate = (available: boolean) => setUpdateAvailable(available);
    const onPrompt = (prompt: BeforeInstallPromptEvent | null) => setDeferredPrompt(prompt);
    updateListeners.add(onUpdate);
    installPromptListeners.add(onPrompt);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('appinstalled', onInstalled);
      mediaQuery?.removeEventListener?.('change', onDisplayChange);
      updateListeners.delete(onUpdate);
      installPromptListeners.delete(onPrompt);
    };
  }, []);

  const promptInstall = useCallback(async () => {
    const prompt = deferredPrompt ?? deferredInstallPrompt;
    if (!prompt) return;
    deferredInstallPrompt = null;
    setDeferredPrompt(null);
    notifyInstallPromptListeners(null);
    try {
      await prompt.prompt();
      await prompt.userChoice;
    } catch {
      // Ignore prompt dismissal/browser errors.
    }
  }, [deferredPrompt]);

  const dismissInstall = useCallback(() => {
    const now = Date.now();
    setDismissedAt(now);
    try {
      localStorage.setItem(DISMISS_KEY, String(now));
    } catch {
      // Ignore storage errors in private mode.
    }
  }, []);

  const applyUpdate = useCallback(() => {
    if (!waitingWorker) return;
    updateRequested = true;
    waitingWorker.postMessage({ type: 'SKIP_WAITING' });
  }, []);

  const isIosSafari = detectIosSafari();
  const showBanner = shouldShowInstallBanner({
    isStandalone,
    hasDeferredPrompt: deferredPrompt !== null,
    isIosSafari,
    dismissedAt,
  });

  return {
    isOnline,
    isStandalone,
    canInstall: deferredPrompt !== null && !isStandalone,
    isIosInstallable: showBanner && isIosSafari && !deferredPrompt,
    updateAvailable,
    promptInstall,
    dismissInstall,
    applyUpdate,
  };
}
