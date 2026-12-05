import { useEffect, useState } from 'preact/hooks';
import { supabase } from '../lib/supabase';
import { sanitizeNextUrl, websiteOrigins } from '../lib/auth-gate';

const SITE_URL = import.meta.env.PUBLIC_SITE_URL as string | undefined;

/**
 * App-owned sign-out hand-off used by the marketing website.
 *
 * postinger.id cannot invalidate the app origin's Supabase session, so the
 * website links here (`/signout?next=<website>`); the real session is cleared
 * on the app origin and the visitor is returned to an allowlisted public page.
 */
export function SignOut() {
  const [message, setMessage] = useState('Mengeluarkan sesi...');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const allowed = [...websiteOrigins(SITE_URL), window.location.origin];
    const next = sanitizeNextUrl(params.get('next'), `${window.location.origin}/signin`, allowed);

    void (async () => {
      try {
        const { error } = await supabase.auth.signOut();
        if (error) throw error;
      } catch {
        // The server could not be reached, but this browser must stop
        // presenting the session after the hand-off.
        await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
        setMessage('Sesi lokal dihapus. Mengalihkan...');
      }
      window.location.replace(next);
    })();
  }, []);

  return (
    <div class="center-page" role="status" aria-live="polite">
      {message}
    </div>
  );
}
