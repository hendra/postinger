import { sanitizeRelativeRedirect } from './redirect';

/**
 * Pure routing/auth decisions for the app shell.
 *
 * Kept free of Preact and Supabase so they can be unit tested and so the three
 * public auth pages share one implementation of the redirect invariant.
 */

export type PublicGateState = 'loading' | 'redirect' | 'render';

/**
 * Decide what a public-only route should do.
 * - session check still pending -> keep the stable loading state
 * - session present -> redirect to the dashboard
 * - otherwise -> render the form
 */
export function publicOnlyDecision(pending: boolean, hasSession: boolean): PublicGateState {
  if (pending) return 'loading';
  return hasSession ? 'redirect' : 'render';
}

const DEFAULT_WEBSITE_URL = 'https://jadwaloka.id';
const DEFAULT_ORIGINS = [DEFAULT_WEBSITE_URL, 'https://www.jadwaloka.id'];

/**
 * Origins the app may hand the visitor back to after sign-out.
 * Derived from the configured public website URL (plus the www variant for
 * production) so staging/local environments keep working.
 */
export function websiteOrigins(configured?: string | null): string[] {
  try {
    const origin = new URL(configured || DEFAULT_WEBSITE_URL).origin;
    if (origin === DEFAULT_WEBSITE_URL) return DEFAULT_ORIGINS;
    return [origin];
  } catch {
    return DEFAULT_ORIGINS;
  }
}

/**
 * Validate the `next` hand-off target. Only absolute http(s) URLs whose origin
 * is explicitly allowed survive; everything else falls back. Prevents the
 * sign-out route from becoming an open redirect.
 */
export function sanitizeNextUrl(
  raw: string | null | undefined,
  fallback: string,
  allowedOrigins: readonly string[]
): string {
  if (!raw) return fallback;
  try {
    const url = new URL(raw, fallback);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return fallback;
    if (!allowedOrigins.includes(url.origin)) return fallback;
    return url.toString();
  } catch {
    return fallback;
  }
}

export function getPostAuthTarget(search: string): string {
  return sanitizeRelativeRedirect(new URLSearchParams(search).get('redirect'));
}

export async function performPasswordSignIn(opts: {
  email: string;
  password: string;
  getSearch: () => string;
  signInWithPassword: (creds: { email: string; password: string }) => Promise<{ error: { message: string } | null }>;
  isMounted: () => boolean;
  setLoading: (loading: boolean) => void;
  setError: (error: string) => void;
  setLocation: (to: string, options?: { replace?: boolean }) => void;
}): Promise<void> {
  // Capture redirect target BEFORE awaiting sign-in so an intermediate
  // onAuthStateChange navigation (e.g. from PublicOnlyRoute) cannot clear
  // window.location.search and cause a fallback redirect to '/'.
  const target = getPostAuthTarget(opts.getSearch());
  opts.setLoading(true);
  opts.setError('');
  const { error: err } = await opts.signInWithPassword({
    email: opts.email.trim(),
    password: opts.password,
  });
  if (!opts.isMounted()) return;
  opts.setLoading(false);
  if (err) opts.setError(err.message);
  else opts.setLocation(target, { replace: true });
}
