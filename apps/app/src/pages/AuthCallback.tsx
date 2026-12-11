import { useEffect } from 'preact/hooks';
import { useLocation } from 'wouter-preact';
import { supabase } from '../lib/supabase';
import { sanitizeRelativeRedirect } from '../lib/redirect';

export function AuthCallback() {
  const [, setLocation] = useLocation();
  useEffect(() => {
    const target = sanitizeRelativeRedirect(new URLSearchParams(window.location.search).get('redirect'));
    const recovery = new URLSearchParams(window.location.search).get('type') === 'recovery'
      || new URLSearchParams(window.location.hash.slice(1)).get('type') === 'recovery';
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) {
        setLocation(recovery ? '/update-password' : target, { replace: true });
      } else {
        const signInUrl = target !== '/' ? `/signin?redirect=${encodeURIComponent(target)}` : '/signin';
        setLocation(signInUrl, { replace: true });
      }
    });
  }, [setLocation]);
  return <div class="center-page">Memproses login...</div>;
}
