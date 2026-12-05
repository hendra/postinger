import { useEffect } from 'preact/hooks';
import { supabase } from '../lib/supabase';
import { websiteOrigins } from '../lib/auth-gate';

const MESSAGE_TYPE = 'postinger:session';
const SITE_URL = import.meta.env.PUBLIC_SITE_URL as string | undefined;

/**
 * Cross-origin session hand-off for the marketing website.
 *
 * `postinger.id` and `app.postinger.id` are different origins, so the website
 * cannot read the app's Supabase session (and must not trust a client-side
 * flag). Instead the website embeds this route in a hidden same-site iframe;
 * it reports only a boolean — never a token — to the allowlisted website
 * origins. Sign-out stays a full-page hand-off to `/signout` so the real
 * session is invalidated.
 */
export function SessionBridge() {
  useEffect(() => {
    if (window.parent === window) return;
    const targets = websiteOrigins(SITE_URL);
    let active = true;

    function report(authenticated: boolean) {
      if (!active) return;
      for (const origin of targets) {
        window.parent.postMessage({ type: MESSAGE_TYPE, authenticated }, origin);
      }
    }

    void supabase.auth.getSession().then(({ data }) => {
      report(Boolean(data.session));
    });

    // Use the session handed to the listener instead of re-reading it, which
    // can deadlock the Supabase auth lock during a state change.
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      report(Boolean(session));
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  return null;
}
