import { useState } from 'preact/hooks';
import { Link } from 'wouter-preact';
import { supabase } from '../lib/supabase';

export function SignUp() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [ok, setOk] = useState(false);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: Event) {
    e.preventDefault();
    setLoading(true); setError('');
    const { error: err } = await supabase.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: `${location.origin}/auth/callback` },
    });
    setLoading(false);
    if (err) setError(err.message); else setOk(true);
  }

  return (
    <div class="auth-page">
      <form class="card auth-card" onSubmit={onSubmit}>
        <h1>Buat akun Postinger</h1>
        <p class="muted">Mulai jadwalkan konten gratis.</p>
        {error && <div class="alert error">{error}</div>}
        {ok ? <div class="alert ok">Cek email kamu untuk konfirmasi akun.</div> : <>
          <label>Email<input type="email" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} required /></label>
          <label>Password<input type="password" minLength={8} value={password} onInput={(e) => setPassword((e.target as HTMLInputElement).value)} required /></label>
          <button class="btn primary" disabled={loading} type="submit">{loading ? 'Memproses...' : 'Daftar'}</button>
        </>}
        <p class="muted">Sudah punya akun? <Link href="/signin">Masuk</Link></p>
      </form>
    </div>
  );
}
