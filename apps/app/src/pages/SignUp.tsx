import { useState } from 'preact/hooks';
import { Link } from 'wouter-preact';
import { supabase } from '../lib/supabase';
import { AuthShell } from '../components/AuthShell';
import { Field } from '../components/Field';
import { GoogleMark } from '../components/GoogleMark';

export function SignUp() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [ok, setOk] = useState(false);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: Event) {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    setError('');
    const { error: err } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: { emailRedirectTo: `${location.origin}/auth/callback` },
    });
    setLoading(false);
    if (err) setError(err.message);
    else setOk(true);
  }

  async function google() {
    setError('');
    const { error: err } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${location.origin}/auth/callback` },
    });
    if (err) setError(err.message);
  }

  return (
    <AuthShell
      title="Buat akun"
      subtitle="Daftar gratis untuk mulai menjadwalkan postingan."
      footer={<>Sudah punya akun? <Link href="/signin">Masuk</Link></>}
    >
      <div class="auth-feedback" aria-live="assertive">
        {error && <div class="alert error" role="alert">{error}</div>}
      </div>

      {ok ? (
        <div class="alert ok" role="status">Cek email kamu untuk konfirmasi akun.</div>
      ) : (
        <>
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

            <Field label="Password" required hint="Minimal 8 karakter.">
              <input
                type="password"
                name="new-password"
                autocomplete="new-password"
                minLength={8}
                value={password}
                onInput={(e) => setPassword((e.target as HTMLInputElement).value)}
                placeholder="Minimal 8 karakter"
                disabled={loading}
                required
              />
            </Field>

            <button class="btn primary btn-block" disabled={loading} type="submit">
              {loading ? 'Memproses...' : 'Daftar'}
            </button>
          </form>

          <div class="auth-divider"><span>atau</span></div>

          <button class="btn btn-block google-btn" type="button" onClick={google} disabled={loading}>
            <GoogleMark />
            Daftar dengan Google
          </button>
        </>
      )}
    </AuthShell>
  );
}
