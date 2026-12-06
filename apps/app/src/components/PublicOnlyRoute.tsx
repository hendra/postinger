import { useEffect, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { Route, useLocation } from 'wouter-preact';
import { supabase } from '../lib/supabase';
import { publicOnlyDecision, type PublicGateState } from '../lib/auth-gate';
import { sanitizeRelativeRedirect } from '../lib/redirect';

/**
 * Public-only route (`/signin`, `/signup`, `/forgot-password`): an existing
 * session is sent to the dashboard (or sanitized `?redirect=` target), and a
 * stable loading state is shown while the session check is pending so the form
 * never flashes for logged-in users.
 */
export function PublicOnlyRoute({ path, component: Component }: { path: string; component: () => preact.JSX.Element }) {
  return <Route path={path}>{() => <PublicOnlyGuard><Component /></PublicOnlyGuard>}</Route>;
}

function getPostAuthTarget(): string {
  return sanitizeRelativeRedirect(new URLSearchParams(window.location.search).get('redirect'));
}

function PublicOnlyGuard({ children }: { children: ComponentChildren }) {
  const [, setLocation] = useLocation();
  const [state, setState] = useState<PublicGateState>(() => publicOnlyDecision(true, false));

  useEffect(() => {
    let mounted = true;

    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      const next = publicOnlyDecision(false, Boolean(data.session));
      setState(next);
      if (next === 'redirect') setLocation(getPostAuthTarget(), { replace: true });
    });

    // Sign-in in another tab (or an OAuth return) must also leave the page.
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session) setLocation(getPostAuthTarget(), { replace: true });
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, [setLocation]);

  if (state !== 'render') {
    return (
      <div class="center-page" role="status" aria-live="polite">
        {state === 'redirect' ? 'Mengalihkan ke dasbor...' : 'Memeriksa sesi...'}
      </div>
    );
  }
  return <>{children}</>;
}
