import { useState } from 'preact/hooks';
import { Link } from 'wouter-preact';
import { supabase } from '../lib/supabase';

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [ok, setOk] = useState(false);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: Event) {
    e.preventDefault();
    setLoading(true); setError('');
    const { error: err } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${location.origin}/auth/callback`,
    });
    setLoading(false);
    if (err) setError(err.message); else setOk(true);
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
            <h1>Lupa password</h1>
            <p class="muted">Masukkan email akunmu. Kami akan kirim tautan reset password.</p>
          </div>

          {error && <div class="alert error">{error}</div>}
          {ok ? (
            <div class="alert ok">Jika email terdaftar, tautan reset password sudah dikirim. Cek inbox kamu.</div>
          ) : (
            <>
              <label>Email
                <input type="email" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} placeholder="nama@email.com" required />
              </label>
              <button class="btn primary btn-block" disabled={loading} type="submit">{loading ? 'Mengirim...' : 'Kirim tautan reset'}</button>
            </>
          )}

          <p class="auth-foot muted"><Link href="/signin">Kembali ke halaman masuk</Link></p>
        </form>
      </div>
    </div>
  );
}
