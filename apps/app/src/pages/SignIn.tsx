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
      <form class="card auth-card" onSubmit={onSubmit}>
        <h1>Masuk ke Postinger</h1>
        <p class="muted">Kelola jadwal posting sosial media kamu.</p>
        {error && <div class="alert error">{error}</div>}
        <label>Email<input type="email" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} required /></label>
        <label>Password<input type="password" value={password} onInput={(e) => setPassword((e.target as HTMLInputElement).value)} required /></label>
        <button class="btn primary" disabled={loading} type="submit">{loading ? 'Memproses...' : 'Masuk'}</button>
        <button class="btn ghost" type="button" onClick={google}>Lanjutkan dengan Google</button>
        <p class="muted">Belum punya akun? <Link href="/signup">Daftar</Link></p>
      </form>
    </div>
  );
}
