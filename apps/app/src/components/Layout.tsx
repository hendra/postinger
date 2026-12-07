import type { ComponentChildren } from 'preact';
import { Link, useLocation } from 'wouter-preact';
import { supabase } from '../lib/supabase';
import { Icon } from './Icon';
import { publishingNav, workspaceNav, type NavItem } from './navigation';

export { publishingNav, workspaceNav } from './navigation';

export function Layout({ children }: { children: ComponentChildren }) {
  const [loc] = useLocation();
  async function logout() {
    await supabase.auth.signOut();
    window.location.href = '/signin';
  }
  const isActive = (href: string) => loc === href;
  const renderNav = (items: NavItem[]) => items.map((item) => (
    <Link
      key={item.href}
      href={item.href}
      class={isActive(item.href) ? 'nav-link active' : 'nav-link'}
      aria-current={isActive(item.href) ? 'page' : undefined}
    >
      <span class="icon"><Icon name={item.icon} size={17} /></span>
      <span>{item.label}</span>
    </Link>
  ));

  return (
    <div class="shell">
      <aside class="sidebar">
        <div>
          <div class="brand">Postinger<span>.id</span></div>
          <div class="small" style="margin:6px 10px 0">Social workspace</div>
        </div>
        <nav aria-label="Navigasi utama">
          <div class="nav-group">
            <div class="nav-group-label">Workspace</div>
            {renderNav(workspaceNav)}
          </div>
          <div class="nav-group">
            <div class="nav-group-label">Publikasi</div>
            {renderNav(publishingNav)}
          </div>
          <div class="nav-group">
            <div class="nav-group-label">Akun</div>
            <Link href="/settings" class={isActive('/settings') ? 'nav-link active' : 'nav-link'} aria-current={isActive('/settings') ? 'page' : undefined}>
              <span class="icon"><Icon name="settings" size={17} /></span>
              <span>Pengaturan</span>
            </Link>
          </div>
        </nav>
        <div class="sidebar-footer">
          <Link href="/composer" class="btn primary"><span class="icon"><Icon name="plus" size={17} /></span>Buat post</Link>
          <button class="btn ghost" onClick={logout}><span class="icon"><Icon name="logout" size={17} /></span>Keluar</button>
        </div>
      </aside>
      <main class="main">{children}</main>
    </div>
  );
}
