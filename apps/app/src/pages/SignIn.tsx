import { useEffect, useRef, useState } from 'preact/hooks';
import { Link, useLocation } from 'wouter-preact';
import { supabase } from '../lib/supabase';
import { getPostAuthTarget, performPasswordSignIn } from '../lib/auth-gate';
import { AuthShell } from '../components/AuthShell';
import { Field } from '../components/Field';
import { GoogleMark } from '../components/GoogleMark';

export function SignIn() {
  const [, setLocation] = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  async function onSubmit(e: Event) {
    e.preventDefault();
    if (loading) return;
    await performPasswordSignIn({
      email,
      password,
      getSearch: () => window.location.search,
      signInWithPassword: (creds) => supabase.auth.signInWithPassword(creds),
      isMounted: () => mountedRef.current,
      setLoading,
      setError,
      setLocation,
    });
  }

  async function google() {
    setError('');
    const target = getPostAuthTarget(window.location.search);
    const redirectTo = target !== '/'
      ? `${location.origin}/auth/callback?redirect=${encodeURIComponent(target)}`
      : `${location.origin}/auth/callback`;
    const { error: err } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo },
    });
    if (err) setError(err.message);
  }

  return (
    <AuthShell
      title="Masuk"
      subtitle="Selamat datang kembali. Masuk untuk mengelola postinganmu."
      footer={<>Belum punya akun? <Link href="/signup">Daftar gratis</Link></>}
    >
      <div class="auth-feedback" aria-live="assertive">
        {error && <div class="alert error" role="alert">{error}</div>}
      </div>

      <form class="auth-form" onSubmit={onSubmit}>
        <Field label="Email" required>
          <input
            type="email"
            name="email"
            autocomplete="email"
            inputmode="email"
            value={email}
            onInput={(e) => setEmail((e.target as HTMLInputElement).value)}
            placeholder="nama@email.com"
            disabled={loading}
            required
          />
        </Field>

        <Field label="Password" required>
          <input
            type="password"
            name="password"
            autocomplete="current-password"
            value={password}
            onInput={(e) => setPassword((e.target as HTMLInputElement).value)}
            placeholder="Masukkan password"
            disabled={loading}
            required
          />
        </Field>

        <div class="auth-row">
          <span />
          <Link href="/forgot-password" class="auth-link">Lupa password?</Link>
        </div>

        <button class="btn primary btn-block" disabled={loading} type="submit">
          {loading ? 'Memproses...' : 'Masuk'}
        </button>
      </form>

      <div class="auth-divider"><span>atau</span></div>

      <button class="btn btn-block google-btn" type="button" onClick={google} disabled={loading}>
        <GoogleMark />
        Lanjutkan dengan Google
      </button>
    </AuthShell>
  );
}
