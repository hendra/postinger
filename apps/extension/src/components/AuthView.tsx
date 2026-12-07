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
    <div class="postinger-card">
      <div class="postinger-header">
        <div class="postinger-brand">
          <span class="postinger-brand-dot" aria-hidden="true" />
          <span>Postinger</span>
        </div>
        {onClose ? (
          <button
            type="button"
            class="postinger-icon-btn"
            aria-label="Close"
            onClick={onClose}
          >
            ×
          </button>
        ) : null}
      </div>

      <div class="postinger-body">
        <div class="postinger-section">
          <strong style={{ fontSize: '15px' }}>Sign in to Postinger</strong>
          <p class="postinger-hint">
            Connect your account to schedule posts and curate images from any page.
          </p>
        </div>

        {error ? (
          <div class="postinger-alert postinger-alert-error" role="alert">
            {error}
          </div>
        ) : null}

        {googlePending ? (
          <div class="postinger-alert postinger-alert-info">
            Complete Google sign-in in the opened tab, then click{' '}
            <button
              type="button"
              class="postinger-link-btn"
              style={{ padding: 0, textDecoration: 'underline', color: '#1d4ed8' }}
              onClick={() => void onRefreshState()}
            >
              Refresh status
            </button>
            .
          </div>
        ) : null}

        <form class="postinger-section" onSubmit={(e) => void handleEmailSignIn(e)}>
          <div class="postinger-section">
            <label class="postinger-label" for="postinger-auth-email">
              Email
            </label>
            <input
              id="postinger-auth-email"
              class="postinger-input"
              type="email"
              required
              autocomplete="email"
              placeholder="you@example.com"
              value={email}
              onInput={(e) => setEmail((e.target as HTMLInputElement).value)}
              disabled={submitting}
            />
          </div>

          <div class="postinger-section">
            <label class="postinger-label" for="postinger-auth-password">
              Password
            </label>
            <input
              id="postinger-auth-password"
              class="postinger-input"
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
            class="postinger-btn postinger-btn-primary"
            disabled={submitting}
            style={{ marginTop: '4px' }}
          >
            {submitting ? 'Signing in...' : 'Sign In'}
          </button>
        </form>

        <div class="postinger-divider">or</div>

        <button
          type="button"
          class="postinger-btn postinger-btn-secondary"
          disabled={submitting || googlePending}
          onClick={() => void handleGoogleAuth()}
        >
          {googlePending ? 'Waiting for Google sign-in...' : 'Continue with Google'}
        </button>
      </div>
    </div>
  );
}
