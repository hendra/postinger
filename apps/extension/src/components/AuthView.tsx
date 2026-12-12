import { useState } from 'preact/hooks';
import type { ExtensionMessage, ExtensionState } from '../lib/messages';

export interface AuthViewProps {
  sendMessage: <T>(message: ExtensionMessage) => Promise<T>;
  onSignedIn: (state: ExtensionState) => void;
  onRefreshState: () => Promise<void>;
  onClose?: () => void;
}

export function AuthView({ sendMessage, onSignedIn, onRefreshState, onClose }: AuthViewProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [googlePending, setGooglePending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleEmailSignIn(event: Event) {
    event.preventDefault();
    if (submitting) return;

    setError(null);
    setSubmitting(true);
    try {
      const nextState = await sendMessage<ExtensionState>({
        type: 'SIGN_IN_EMAIL',
        email: email.trim(),
        password,
      });
      onSignedIn(nextState);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleGoogleAuth() {
    if (submitting || googlePending) return;

    setError(null);
    setGooglePending(true);
    try {
      await sendMessage<{ started: boolean }>({ type: 'START_GOOGLE_AUTH' });
    } catch (err) {
      setGooglePending(false);
      setError(err instanceof Error ? err.message : 'Could not start Google sign-in.');
    }
  }

  return (
    <div class="jadwaloka-card">
      <div class="jadwaloka-header">
        <div class="jadwaloka-brand">
          <span class="jadwaloka-brand-dot" aria-hidden="true" />
          <span>Jadwaloka</span>
        </div>
        {onClose ? (
          <button
            type="button"
            class="jadwaloka-icon-btn"
            aria-label="Close"
            onClick={onClose}
          >
            ×
          </button>
        ) : null}
      </div>

      <div class="jadwaloka-body">
        <div class="jadwaloka-section">
          <strong style={{ fontSize: '15px' }}>Sign in to Jadwaloka</strong>
          <p class="jadwaloka-hint">
            Connect your account to schedule posts and curate images from any page.
          </p>
        </div>

        {error ? (
          <div class="jadwaloka-alert jadwaloka-alert-error" role="alert">
            {error}
          </div>
        ) : null}

        {googlePending ? (
          <div class="jadwaloka-alert jadwaloka-alert-info">
            Complete Google sign-in in the opened tab, then click{' '}
            <button
              type="button"
              class="jadwaloka-link-btn"
              style={{ padding: 0, textDecoration: 'underline', color: '#1d4ed8' }}
              onClick={() => void onRefreshState()}
            >
              Refresh status
            </button>
            .
          </div>
        ) : null}

        <form class="jadwaloka-section" onSubmit={(e) => void handleEmailSignIn(e)}>
          <div class="jadwaloka-section">
            <label class="jadwaloka-label" for="jadwaloka-auth-email">
              Email
            </label>
            <input
              id="jadwaloka-auth-email"
              class="jadwaloka-input"
              type="email"
              required
              autocomplete="email"
              placeholder="you@example.com"
              value={email}
              onInput={(e) => setEmail((e.target as HTMLInputElement).value)}
              disabled={submitting}
            />
          </div>

          <div class="jadwaloka-section">
            <label class="jadwaloka-label" for="jadwaloka-auth-password">
              Password
            </label>
            <input
              id="jadwaloka-auth-password"
              class="jadwaloka-input"
              type="password"
              required
              autocomplete="current-password"
              placeholder="••••••••"
              value={password}
              onInput={(e) => setPassword((e.target as HTMLInputElement).value)}
              disabled={submitting}
            />
          </div>

          <button
            type="submit"
            class="jadwaloka-btn jadwaloka-btn-primary"
            disabled={submitting}
            style={{ marginTop: '4px' }}
          >
            {submitting ? 'Signing in...' : 'Sign In'}
          </button>
        </form>

        <div class="jadwaloka-divider">or</div>

        <button
          type="button"
          class="jadwaloka-btn jadwaloka-btn-secondary"
          disabled={submitting || googlePending}
          onClick={() => void handleGoogleAuth()}
        >
          {googlePending ? 'Waiting for Google sign-in...' : 'Continue with Google'}
        </button>
      </div>
    </div>
  );
}
