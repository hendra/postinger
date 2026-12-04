import { useState } from 'preact/hooks';
import { Link, useLocation } from 'wouter-preact';
import { supabase } from '../lib/supabase';

export function SignIn() {
  const [, setLocation] = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: Event) {
    e.preventDefault();
    setLoading(true); setError('');
    const { error: err } = await supabase.auth.signInWithPassword({ email, password });
    setLoading(false);
    if (err) setError(err.message); else setLocation('/');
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
    <div class="auth-page">
      <div class="auth-shell">
        <div class="auth-brand">
          <a class="brand auth-brand-mark" href="https://postinger.id">Postinger<span>.id</span></a>
          <p class="muted">Jadwalkan dan kelola posting sosial media dari satu tempat.</p>
        </div>

        <form class="card auth-card" onSubmit={onSubmit}>
          <div class="auth-card-head">
            <h1>Masuk</h1>
            <p class="muted">Selamat datang kembali. Masuk untuk mengelola postinganmu.</p>
          </div>

          {error && <div class="alert error">{error}</div>}

          <label>Email
            <input type="email" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} placeholder="nama@email.com" required />
          </label>

          <label>Password
            <input type="password" value={password} onInput={(e) => setPassword((e.target as HTMLInputElement).value)} placeholder="Masukkan password" required />
          </label>

          <div class="auth-row">
            <span />
            <Link href="/forgot-password" class="auth-link">Lupa password?</Link>
          </div>

          <button class="btn primary btn-block" disabled={loading} type="submit">{loading ? 'Memproses...' : 'Masuk'}</button>

          <div class="auth-divider"><span>atau</span></div>

          <button class="btn btn-block google-btn" type="button" onClick={google}>
            <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34.1 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.1-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34.1 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.3 0-9.7-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.1-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.1-.1-2.4-.4-3.5z"/></svg>
            Lanjutkan dengan Google
          </button>

          <p class="auth-foot muted">Belum punya akun? <Link href="/signup">Daftar</Link></p>
        </form>
      </div>
    </div>
  );
}
