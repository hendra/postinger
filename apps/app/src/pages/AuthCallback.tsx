import { useEffect } from 'preact/hooks';
import { useLocation } from 'wouter-preact';
import { supabase } from '../lib/supabase';
import { sanitizeRelativeRedirect } from '../lib/redirect';

export function AuthCallback() {
  const [, setLocation] = useLocation();
  useEffect(() => {
    const target = sanitizeRelativeRedirect(new URLSearchParams(window.location.search).get('redirect'));
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) {
        setLocation(target, { replace: true });
      } else {
        const signInUrl = target !== '/' ? `/signin?redirect=${encodeURIComponent(target)}` : '/signin';
        setLocation(signInUrl, { replace: true });
      }
    });
  }, [setLocation]);
  return <div class="center-page">Memproses login...</div>;
}
