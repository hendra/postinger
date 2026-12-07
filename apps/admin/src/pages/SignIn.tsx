import { useState } from 'preact/hooks';
import { useLocation } from 'wouter-preact';
import {
  AlertTriangleIcon,
  EyeIcon,
  EyeOffIcon,
  LockIcon,
  MailIcon,
  RefreshIcon,
} from '../components/Icons';
import { supabase } from '../lib/supabase';

export function SignIn() {
  const [, setLocation] = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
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
        <div class="brand-mark" aria-label="Postinger Admin">
          <span class="brand-dot" aria-hidden="true" />
          <span>Postinger</span>
          <span class="admin-pill">Admin</span>
        </div>

        <h1 id="admin-signin-title">Masuk ke panel operasional</h1>
        <p>Gunakan akun admin Postinger untuk memantau kesehatan publisher, postingan, dan pengguna.</p>

        <div aria-live="polite" class="sr-only">
          {loading ? 'Sedang masuk.' : error || ''}
        </div>
        {error && (
          <div class="alert error" role="alert">
            <AlertTriangleIcon size={16} />
            <span>{error}</span>
          </div>
        )}

        <label class="field" for="admin-email">
          <span class="field-label">Email</span>
          <div class="input-group">
            <span class="input-icon">
              <MailIcon size={16} />
            </span>
            <input
              id="admin-email"
              class="has-left-icon"
              type="email"
              autoComplete="email"
              autoCapitalize="none"
              spellcheck={false}
              required
              value={email}
              onInput={(e) => setEmail((e.target as HTMLInputElement).value)}
              placeholder="nama@postinger.id"
            />
          </div>
        </label>

        <label class="field" for="admin-password">
          <span class="field-label">Kata sandi</span>
          <div class="input-group">
            <span class="input-icon">
              <LockIcon size={16} />
            </span>
            <input
              id="admin-password"
              class="has-left-icon has-right-action"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              required
              value={password}
              onInput={(e) => setPassword((e.target as HTMLInputElement).value)}
              placeholder="Masukkan kata sandi"
            />
            <button
              type="button"
              class="input-action"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
              title={showPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
            >
              {showPassword ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
            </button>
          </div>
        </label>

        <button class="btn primary full" type="submit" disabled={loading} aria-busy={loading}>
          {loading ? <RefreshIcon size={15} className="spin" /> : null}
          <span>{loading ? 'Memproses...' : 'Masuk'}</span>
        </button>
      </form>
    </main>
  );
}
