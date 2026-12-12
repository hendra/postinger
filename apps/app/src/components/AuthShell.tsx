import type { ComponentChildren } from 'preact';
import { Link } from 'wouter-preact';
import {
  ArrowLeftIcon,
  BarChartIcon,
  BrandBoltIcon,
  CalendarIcon,
  LayersIcon,
  MediaIcon,
  ShieldCheckIcon,
} from './AuthIcons';

const SITE_URL = (import.meta.env.PUBLIC_SITE_URL as string | undefined) || 'https://jadwaloka.id';

interface AuthShellProps {
  title: string;
  subtitle: string;
  authMode?: 'signin' | 'signup';
  children: ComponentChildren;
  footer?: ComponentChildren;
}

const WORKFLOW_HIGHLIGHTS = [
  {
    icon: LayersIcon,
    title: 'Multi-platform serentak',
    desc: 'Instagram, TikTok, YouTube, dan Facebook dalam satu alur kerja.',
  },
  {
    icon: CalendarIcon,
    title: 'Kalender & antrean rapi',
    desc: 'Atur jadwal tayang mingguan tanpa takut konten terlewat.',
  },
  {
    icon: MediaIcon,
    title: 'Media library terpusat',
    desc: 'Simpan aset visual dan gunakan ulang di berbagai kampanye.',
  },
  {
    icon: BarChartIcon,
    title: 'Analitik performa',
    desc: 'Pantau status publikasi dan hasil konten dari satu dashboard.',
  },
] as const;

function BrandLockup() {
  return (
    <a class="auth-brand-link" href={SITE_URL}>
      <span class="auth-brand-badge" aria-hidden="true">
        <BrandBoltIcon size={18} />
      </span>
      <span class="auth-brand-wordmark">
        Jadwaloka<span>.id</span>
      </span>
    </a>
  );
}

/**
 * Shared 50/50 split-screen frame for sign-in, sign-up, and password reset.
 * Desktop shows the product value proposition on the left and the focused
 * auth card on the right; mobile collapses cleanly to a single column.
 */
export function AuthShell({ title, subtitle, authMode, children, footer }: AuthShellProps) {
  const search = typeof window !== 'undefined' ? window.location.search : '';
  const signInHref = search ? `/signin${search}` : '/signin';
  const signUpHref = search ? `/signup${search}` : '/signup';

  return (
    <div class="auth-page">
      <aside class="auth-showcase" aria-label="Ringkasan platform Jadwaloka">
        <div class="auth-showcase-top">
          <BrandLockup />
        </div>

        <div class="auth-showcase-body">
          <div class="auth-showcase-pill">
            <span class="auth-showcase-dot" aria-hidden="true" />
            <span>Untuk kreator &amp; tim media sosial</span>
          </div>
          <h2 class="auth-showcase-title">
            Jadwalkan sekali, terbit serentak di semua kanal.
          </h2>
          <p class="auth-showcase-subtitle">
            Tulis caption, unggah media, dan atur jadwal posting ke seluruh akun sosial media kamu dari satu workspace.
          </p>

          <div class="auth-feature-grid">
            {WORKFLOW_HIGHLIGHTS.map((item) => {
              const Icon = item.icon;
              return (
                <div class="auth-feature-tile" key={item.title}>
                  <span class="auth-feature-icon" aria-hidden="true">
                    <Icon size={18} />
                  </span>
                  <h3>{item.title}</h3>
                  <p>{item.desc}</p>
                </div>
              );
            })}
          </div>
        </div>

        <footer class="auth-showcase-foot">
          <span>&copy; 2026 Jadwaloka.id</span>
          <span class="auth-trust-badge">
            <ShieldCheckIcon size={15} />
            Akses aman lewat Supabase
          </span>
        </footer>
      </aside>

      <main class="auth-stage">
        <div class="auth-stage-inner">
          <div class="auth-mobile-brand">
            <BrandLockup />
          </div>

          <section class="auth-card" aria-labelledby="auth-title">
            {authMode && (
              <nav class="auth-switcher" aria-label="Pilih mode autentikasi">
                <Link
                  href={signInHref}
                  class={`auth-switcher-tab${authMode === 'signin' ? ' is-active' : ''}`}
                  aria-current={authMode === 'signin' ? 'page' : undefined}
                >
                  Masuk
                </Link>
                <Link
                  href={signUpHref}
                  class={`auth-switcher-tab${authMode === 'signup' ? ' is-active' : ''}`}
                  aria-current={authMode === 'signup' ? 'page' : undefined}
                >
                  Daftar
                </Link>
              </nav>
            )}

            <div class="auth-card-head">
              <h1 id="auth-title">{title}</h1>
              <p class="auth-card-subtitle">{subtitle}</p>
            </div>

            {children}

            {footer && <p class="auth-foot">{footer}</p>}
          </section>

          <div class="auth-stage-meta">
            <a href={SITE_URL} class="auth-back-link">
              <ArrowLeftIcon size={15} />
              Kembali ke Beranda
            </a>
            <p class="auth-mobile-trust">
              <ShieldCheckIcon size={14} />
              Akses aman lewat Supabase
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
