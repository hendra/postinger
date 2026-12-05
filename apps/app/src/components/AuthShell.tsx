import type { ComponentChildren } from 'preact';

const SITE_URL = (import.meta.env.PUBLIC_SITE_URL as string | undefined) || 'https://postinger.id';

interface AuthShellProps {
  title: string;
  subtitle: string;
  children: ComponentChildren;
  footer?: ComponentChildren;
}

/**
 * Shared frame for sign-in, sign-up and password reset so the three screens
 * read as one auth system: brand header, one card, one primary action.
 */
export function AuthShell({ title, subtitle, children, footer }: AuthShellProps) {
  return (
    <div class="auth-page">
      <main class="auth-shell">
        <header class="auth-brand">
          <a class="brand auth-brand-mark" href={SITE_URL}>Postinger<span>.id</span></a>
          <p class="muted auth-tagline">Jadwalkan sekali. Posting ke semua kanal.</p>
        </header>

        <section class="card auth-card" aria-labelledby="auth-title">
          <div class="auth-card-head">
            <h1 id="auth-title">{title}</h1>
            <p class="muted">{subtitle}</p>
          </div>
          {children}
        </section>

        {footer && <p class="auth-foot muted">{footer}</p>}
        <p class="auth-trust muted">Akses aman lewat Supabase. Kami tidak pernah menyimpan password kamu.</p>
      </main>
    </div>
  );
}
