import { useState } from 'preact/hooks';
import { Link } from 'wouter-preact';
import { supabase } from '../lib/supabase';
import { AuthShell } from '../components/AuthShell';
import { ArrowLeftIcon, ArrowRightIcon, MailIcon } from '../components/AuthIcons';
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
      redirectTo: `${location.origin}/auth/callback?type=recovery`,
    });
    setLoading(false);
    if (err) setError(err.message);
    else setOk(true);
  }

  return (
    <AuthShell
      title="Lupa password?"
      subtitle="Masukkan email akunmu. Kami akan kirim tautan untuk membuat password baru."
      footer={
        <Link href="/signin" class="auth-inline-link auth-inline-back">
          <ArrowLeftIcon size={14} />
          Kembali ke halaman masuk
        </Link>
      }
    >
      <div class="auth-feedback" aria-live="assertive">
        {error && <div class="alert error" role="alert">{error}</div>}
      </div>

      {ok ? (
        <div class="auth-status-box" role="status">
          <div class="alert ok">
            Jika email <strong>{email.trim()}</strong> terdaftar, tautan reset password sudah dikirim. Cek inbox atau folder spam kamu.
          </div>
          <Link href="/signin" class="btn primary btn-block auth-submit-btn">
            <span>Kembali ke halaman masuk</span>
            <ArrowRightIcon />
          </Link>
        </div>
      ) : (
        <form class="auth-form" onSubmit={onSubmit}>
          <Field label="Email" required>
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
          </Field>

          <button class="btn primary btn-block auth-submit-btn" disabled={loading} type="submit">
            <span>{loading ? 'Mengirim...' : 'Kirim tautan reset'}</span>
            {!loading && <ArrowRightIcon />}
          </button>
        </form>
      )}
    </AuthShell>
  );
}
