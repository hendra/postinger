import { useState } from 'preact/hooks';
import { useLocation } from 'wouter-preact';
import { supabase } from '../lib/supabase';
import { AuthShell } from '../components/AuthShell';
import { ArrowRightIcon } from '../components/AuthIcons';
import { Field } from '../components/Field';
import { PasswordInput } from '../components/PasswordInput';

export function UpdatePassword() {
  const [, setLocation] = useLocation();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function onSubmit(event: Event) {
    event.preventDefault();
    if (loading) return;
    if (password !== confirmation) {
      setError('Konfirmasi password tidak cocok.');
      return;
    }

    setLoading(true);
    setError('');
    const { error: updateError } = await supabase.auth.updateUser({ password });
    setLoading(false);
    if (updateError) {
      setError(updateError.message);
      return;
    }

    await supabase.auth.signOut({ scope: 'local' });
    setLocation('/signin?password=updated', { replace: true });
  }

  return (
    <AuthShell title="Buat password baru" subtitle="Pilih password baru untuk akun Jadwaloka kamu.">
      <div class="auth-feedback" aria-live="assertive">
        {error && <div class="alert error" role="alert">{error}</div>}
      </div>
      <form class="auth-form" onSubmit={onSubmit}>
        <Field label="Password baru" required hint="Minimal 8 karakter.">
          <PasswordInput name="new-password" autocomplete="new-password" minLength={8} value={password} onInput={setPassword} placeholder="Minimal 8 karakter" disabled={loading} required />
        </Field>
        <Field label="Konfirmasi password baru" required>
          <PasswordInput name="confirm-password" autocomplete="new-password" minLength={8} value={confirmation} onInput={setConfirmation} placeholder="Ulangi password baru" disabled={loading} required />
        </Field>
        <button class="btn primary btn-block auth-submit-btn" disabled={loading} type="submit">
          <span>{loading ? 'Menyimpan...' : 'Simpan password baru'}</span>
          {!loading && <ArrowRightIcon />}
        </button>
      </form>
    </AuthShell>
  );
}
