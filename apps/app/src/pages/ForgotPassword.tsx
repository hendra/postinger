import { useState } from 'preact/hooks';
import { Link } from 'wouter-preact';
import { supabase } from '../lib/supabase';
import { AuthShell } from '../components/AuthShell';
import { Field } from '../components/Field';

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [ok, setOk] = useState(false);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: Event) {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    setError('');
    const { error: err } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${location.origin}/auth/callback`,
    });
    setLoading(false);
    if (err) setError(err.message);
    else setOk(true);
  }

  return (
    <AuthShell
      title="Lupa password"
      subtitle="Masukkan email akunmu. Kami akan kirim tautan untuk membuat password baru."
      footer={<Link href="/signin">Kembali ke halaman masuk</Link>}
    >
      <div class="auth-feedback" aria-live="assertive">
        {error && <div class="alert error" role="alert">{error}</div>}
      </div>

      {ok ? (
        <div class="alert ok" role="status">
          Jika email terdaftar, tautan reset password sudah dikirim. Cek inbox kamu.
        </div>
      ) : (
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

          <button class="btn primary btn-block" disabled={loading} type="submit">
            {loading ? 'Mengirim...' : 'Kirim tautan reset'}
          </button>
        </form>
      )}
    </AuthShell>
  );
}
