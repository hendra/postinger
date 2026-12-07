import { useEffect, useRef, useState } from 'preact/hooks';
import { Link, useLocation } from 'wouter-preact';
import { supabase } from '../lib/supabase';
import { getPostAuthTarget, performPasswordSignIn } from '../lib/auth-gate';
import { AuthShell } from '../components/AuthShell';
import { ArrowRightIcon, MailIcon } from '../components/AuthIcons';
import { GoogleMark } from '../components/GoogleMark';
import { PasswordInput } from '../components/PasswordInput';
import { RequiredMark } from '../components/Field';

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
      authMode="signin"
      title="Selamat datang kembali"
      subtitle="Masuk untuk mengelola jadwal dan postinganmu."
      footer={<>Belum punya akun? <Link href="/signup" class="auth-inline-link">Daftar gratis</Link></>}
    >
      <div class="auth-feedback" aria-live="assertive">
        {error && <div class="alert error" role="alert">{error}</div>}
      </div>

      <form class="auth-form" onSubmit={onSubmit}>
        <label class="field">
          <span class="field-label">
            Email <RequiredMark />
          </span>
          <div class="auth-input-wrap">
            <span class="auth-input-icon" aria-hidden="true">
              <MailIcon />
            </span>
            <input
              class="auth-input has-icon"
              type="email"
              name="email"
              autocomplete="email"
              inputmode="email"
              value={email}
              onInput={(e) => setEmail((e.target as HTMLInputElement).value)}
              placeholder="nama@bisnis.id"
              disabled={loading}
              required
            />
          </div>
        </label>

        <div class="field">
          <div class="auth-label-row">
            <label for="signin-password" class="field-label">
              Password <RequiredMark />
            </label>
            <Link href="/forgot-password" class="auth-link">Lupa password?</Link>
          </div>
          <div class="auth-password-field" id="signin-password-wrap">
            <PasswordInput
              id="signin-password"
              name="password"
              autocomplete="current-password"
              value={password}
              onInput={setPassword}
              placeholder="Masukkan password"
              disabled={loading}
              required
            />
          </div>
        </div>

        <button class="btn primary btn-block auth-submit-btn" disabled={loading} type="submit">
          <span>{loading ? 'Memproses...' : 'Masuk'}</span>
          {!loading && <ArrowRightIcon />}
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
