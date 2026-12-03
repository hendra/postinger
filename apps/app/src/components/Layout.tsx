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
    { href: '/composer', label: 'Buat Post' },
    { href: '/accounts', label: 'Akun Sosial' },
  ];
  return (
    <div class="shell">
      <aside class="sidebar">
        <div class="brand">Postinger<span>.id</span></div>
        <nav>
          {nav.map((n) => <Link key={n.href} href={n.href} class={loc === n.href ? 'nav-link active' : 'nav-link'}>{n.label}</Link>)}
        </nav>
        <button class="btn ghost" onClick={logout}>Keluar</button>
      </aside>
      <main class="main">{children}</main>
    </div>
  );
}
