import { useEffect, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { Route, useLocation } from 'wouter-preact';
import { supabase } from '../lib/supabase';

export function ProtectedRoute({ path, component: Component }: { path: string; component: () => preact.JSX.Element }) {
  return <Route path={path}>{() => <Guard><Component /></Guard>}</Route>;
}

function Guard({ children }: { children: ComponentChildren }) {
  const [, setLocation] = useLocation();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let mounted = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      if (!data.session) setLocation('/signin');
      else setReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session) setLocation('/signin');
    });
    return () => { mounted = false; sub.subscription.unsubscribe(); };
  }, [setLocation]);

  if (!ready) return <div class="center-page">Memuat...</div>;
  return <>{children}</>;
}
