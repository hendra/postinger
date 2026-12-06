import type { ComponentChildren } from 'preact';
import { Link, useLocation } from 'wouter-preact';
import { supabase } from '../lib/supabase';

export function Layout({ children }: { children: ComponentChildren }) {
  const [loc] = useLocation();
  async function logout() {
    await supabase.auth.signOut();
    window.location.href = '/signin';
  }
  const nav = [
    { href: '/', label: 'Antrian' },
    { href: '/calendar', label: 'Kalender' },
    { href: '/analytics', label: 'Analitik' },
    { href: '/composer', label: 'Buat Post' },
    { href: '/media', label: 'Media' },
    { href: '/accounts', label: 'Akun Sosial' },
    { href: '/settings', label: 'Pengaturan' },
  ];
  return (
    <div class="shell">
      <aside class="sidebar">
        <div>
          <div class="brand">Postinger<span>.id</span></div>
          <div class="small" style="margin-top:4px">Social scheduler</div>
        </div>
        <nav aria-label="Navigasi utama">
          {nav.map((n) => <Link key={n.href} href={n.href} class={loc === n.href ? 'nav-link active' : 'nav-link'} aria-current={loc === n.href ? 'page' : undefined}>{n.label}</Link>)}
        </nav>
        <button class="btn ghost" onClick={logout}>Keluar</button>
      </aside>
      <main class="main">{children}</main>
    </div>
  );
}
