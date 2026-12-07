import { useState } from 'preact/hooks';
import { Link } from 'wouter-preact';
import { supabase } from '../lib/supabase';
import { AuthShell } from '../components/AuthShell';
import { ArrowRightIcon, MailIcon } from '../components/AuthIcons';
import { Field } from '../components/Field';
import { GoogleMark } from '../components/GoogleMark';
import { PasswordInput } from '../components/PasswordInput';

const SITE_URL = (import.meta.env.PUBLIC_SITE_URL as string | undefined) || 'https://postinger.id';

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
      authMode="signup"
      title="Buat akun gratis"
      subtitle="Mulai jadwalkan konten ke semua kanal dalam hitungan menit."
      footer={<>Sudah punya akun? <Link href="/signin" class="auth-inline-link">Masuk</Link></>}
    >
      <div class="auth-feedback" aria-live="assertive">
        {error && <div class="alert error" role="alert">{error}</div>}
      </div>

      {ok ? (
        <div class="auth-status-box" role="status">
          <div class="alert ok">
            Tautan konfirmasi sudah dikirim ke <strong>{email.trim()}</strong>. Cek inbox atau folder spam kamu untuk mengaktifkan akun.
          </div>
          <Link href="/signin" class="btn btn-block">
            Ke halaman masuk
          </Link>
        </div>
      ) : (
        <>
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

            <Field label="Password" required hint="Minimal 8 karakter.">
              <PasswordInput
                name="new-password"
                autocomplete="new-password"
                minLength={8}
                value={password}
                onInput={setPassword}
                placeholder="Minimal 8 karakter"
                disabled={loading}
                required
              />
            </Field>

            <button class="btn primary btn-block auth-submit-btn" disabled={loading} type="submit">
              <span>{loading ? 'Memproses...' : 'Daftar Gratis'}</span>
              {!loading && <ArrowRightIcon />}
            </button>
          </form>

          <div class="auth-divider"><span>atau</span></div>

          <button class="btn btn-block google-btn" type="button" onClick={google} disabled={loading}>
            <GoogleMark />
            Daftar dengan Google
          </button>

          <p class="auth-legal">
            Dengan mendaftar, kamu menyetujui{' '}
            <a href={`${SITE_URL}/syarat-ketentuan`} target="_blank" rel="noreferrer">
              Syarat &amp; Ketentuan
            </a>{' '}
            serta{' '}
            <a href={`${SITE_URL}/kebijakan-privasi`} target="_blank" rel="noreferrer">
              Kebijakan Privasi
            </a>{' '}
            Postinger.id.
          </p>
        </>
      )}
    </AuthShell>
  );
}
