import { useEffect, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { Route, useLocation } from 'wouter-preact';
import { supabase } from '../lib/supabase';
import { api, ApiError } from '../lib/api';

export function ProtectedRoute({ path, component: Component }: { path: string; component: () => preact.JSX.Element }) {
  return <Route path={path}>{() => <Guard><Component /></Guard>}</Route>;
}

function Guard({ children }: { children: ComponentChildren }) {
  const [, setLocation] = useLocation();
  const [ready, setReady] = useState(false);
  const [forbidden, setForbidden] = useState('');

  useEffect(() => {
    let mounted = true;
    (async () => {
      const { data } = await supabase.auth.getSession();
      if (!mounted) return;
      if (!data.session) { setLocation('/signin'); return; }
      try {
        await api('/v1/admin/stats');
        if (mounted) setReady(true);
      } catch (e: any) {
        if (!mounted) return;
        if (e instanceof ApiError && e.status === 403) setForbidden('Akses admin diperlukan.');
        else setLocation('/signin');
      }
    })();
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => { if (!session) setLocation('/signin'); });
    return () => { mounted = false; sub.subscription.unsubscribe(); };
  }, [setLocation]);

  if (forbidden) return <div class="center-page"><div class="card"><h2>Akses ditolak</h2><p class="muted">{forbidden}</p></div></div>;
  if (!ready) return <div class="center-page">Memuat...</div>;
  return <>{children}</>;
}
