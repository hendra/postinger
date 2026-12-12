import { useEffect, useRef, useState } from 'preact/hooks';
import { supabase } from '../lib/supabase';
import {
  buildExtensionAuthPayload,
  parseExtensionAuthState,
} from '../lib/extension-auth';
import { GoogleMark } from '../components/GoogleMark';

const EXT_STATE_STORAGE_KEY = 'jadwaloka_extension_auth_state';

function resolveExtensionState(): string | null {
  const fromQuery = parseExtensionAuthState(window.location.search);
  if (fromQuery) {
    try {
      sessionStorage.setItem(EXT_STATE_STORAGE_KEY, fromQuery);
    } catch {
      // Ignore storage errors in restricted contexts
    }
    return fromQuery;
  }

  try {
    const stored = sessionStorage.getItem(EXT_STATE_STORAGE_KEY);
    if (stored) {
      return parseExtensionAuthState(`?ext_state=${encodeURIComponent(stored)}`);
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }

  return null;
}

export function ExtensionAuth() {
  const [extState] = useState<string | null>(() => resolveExtensionState());
  const [status, setStatus] = useState<'loading' | 'unauthenticated' | 'connected' | 'invalid'>(
    () => (resolveExtensionState() ? 'loading' : 'invalid')
  );
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const postedRef = useRef(false);

  useEffect(() => {
    if (!extState) {
      setStatus('invalid');
      return;
    }

    let active = true;

    const handoffSession = (accessToken: string, refreshToken: string) => {
      if (!active || postedRef.current) return;
      postedRef.current = true;
      window.postMessage(
        buildExtensionAuthPayload({
          state: extState,
          accessToken,
          refreshToken,
        }),
        window.location.origin
      );
      try {
        sessionStorage.removeItem(EXT_STATE_STORAGE_KEY);
      } catch {
        // Ignore storage errors
      }
      setStatus('connected');
    };

    supabase.auth.getSession().then(({ data, error: sessionErr }) => {
      if (!active) return;
      if (sessionErr) {
        setError(sessionErr.message);
        setStatus('unauthenticated');
        return;
      }
      if (data.session?.access_token) {
        handoffSession(data.session.access_token, data.session.refresh_token ?? '');
      } else {
        setStatus('unauthenticated');
      }
    });

    const { data: subscription } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      if (session?.access_token) {
        handoffSession(session.access_token, session.refresh_token ?? '');
      }
    });

    return () => {
      active = false;
      subscription.subscription.unsubscribe();
    };
  }, [extState]);

  async function handleGoogleSignIn() {
    setError('');
    setSubmitting(true);
    const { error: err } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/extension-auth`,
      },
    });
    if (err) {
      setError(err.message);
      setSubmitting(false);
    }
  }

  if (status === 'invalid') {
    return (
      <div class="center-page">
        <div class="card" style="max-width: 420px; width: 100%; text-align: center;">
          <h1>Invalid Extension Request</h1>
          <p>Missing or invalid extension state parameter. Please start sign-in from the Jadwaloka Extension.</p>
        </div>
      </div>
    );
  }

  if (status === 'connected') {
    return (
      <div class="center-page">
        <div class="card" style="max-width: 420px; width: 100%; text-align: center;">
          <h1>Extension connected! You can close this tab.</h1>
        </div>
      </div>
    );
  }

  if (status === 'loading') {
    return <div class="center-page">Checking session...</div>;
  }

  return (
    <div class="center-page">
      <div class="card" style="max-width: 420px; width: 100%; text-align: center;">
        <h1>Connect Jadwaloka Extension</h1>
        <p>Sign in with your Google account to connect the Jadwaloka browser extension.</p>
        {error && (
          <div class="alert error" role="alert" style="margin-bottom: 1rem;">
            {error}
          </div>
        )}
        <button
          class="btn btn-block google-btn"
          type="button"
          onClick={handleGoogleSignIn}
          disabled={submitting}
        >
          <GoogleMark />
          Sign in with Google to connect Jadwaloka Extension
        </button>
      </div>
    </div>
  );
}
