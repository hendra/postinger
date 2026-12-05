import { useState } from 'preact/hooks';
import { useLocation } from 'wouter-preact';
import { supabase } from '../lib/supabase';

export function SignIn() {
  const [, setLocation] = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: Event) {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    setError('');
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setLoading(false);
    if (error) {
      setError(error.message || 'Gagal masuk. Periksa email dan kata sandi.');
      return;
    }
    setLocation('/');
  }

  return (
    <main class="auth-wrap">
      <form class="auth-card" onSubmit={onSubmit} aria-labelledby="admin-signin-title" noValidate={false}>
        <div class="brand-mark" aria-label="Postinger">
          <span class="brand-dot" aria-hidden="true"></span>
          <span>Postinger</span>
        </div>
        <p class="small" style="margin:0 0 10px;font-weight:700;color:#6B5BD6;text-transform:uppercase;letter-spacing:.04em">Admin</p>
        <h1 id="admin-signin-title">Masuk ke panel operasional</h1>
        <p>Gunakan akun admin Postinger untuk memantau pengguna, postingan, dan log.</p>

        <div aria-live="polite" class="sr-only">{loading ? 'Sedang masuk.' : error || ''}</div>
        {error && <div class="alert error" role="alert">{error}</div>}

        <label class="field" for="admin-email">
          <span>Email</span>
          <input
            id="admin-email"
            type="email"
            autoComplete="email"
            autoCapitalize="none"
            spellcheck={false}
            required
            value={email}
            onInput={(e) => setEmail((e.target as HTMLInputElement).value)}
            placeholder="nama@postinger.id"
          />
        </label>

        <label class="field" for="admin-password">
          <span>Kata sandi</span>
          <input
            id="admin-password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onInput={(e) => setPassword((e.target as HTMLInputElement).value)}
            placeholder="Masukkan kata sandi"
          />
        </label>

        <button class="btn primary full" type="submit" disabled={loading} aria-busy={loading}>
          {loading ? 'Memproses...' : 'Masuk'}
        </button>
      </form>
    </main>
  );
}
