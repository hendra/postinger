import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Link, useLocation } from 'wouter-preact';
import { supabase } from '../lib/supabase';
import { usePwaState } from '../pwa/usePwaState';
import { Icon } from './Icon';
import { PwaBanners } from './PwaBanners';
import { mobileMoreNav, mobilePrimaryNav, publishingNav, workspaceNav, type NavItem } from './navigation';

export { mobileMoreNav, mobilePrimaryNav, publishingNav, workspaceNav } from './navigation';

export function Layout({ children }: { children: ComponentChildren }) {
  const [loc] = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);
  const pwa = usePwaState();

  async function logout() {
    await supabase.auth.signOut();
    window.location.href = '/signin';
  }

  useEffect(() => {
    setMoreOpen(false);
  }, [loc]);

  useEffect(() => {
    if (!moreOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMoreOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [moreOpen]);

  const isActive = (href: string) => loc === href;
  const isMoreRouteActive = mobileMoreNav.some((item) => item.href === loc);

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
          {pwa.canInstall ? (
            <button type="button" class="btn" onClick={() => void pwa.promptInstall()}>
              <span class="icon"><Icon name="plus" size={16} /></span>Pasang aplikasi
            </button>
          ) : null}
          <button type="button" class="btn ghost" onClick={logout}><span class="icon"><Icon name="logout" size={17} /></span>Keluar</button>
        </div>
      </aside>

      <div class="shell-body">
        <header class="mobile-topbar">
          <div class="brand">Postinger<span>.id</span></div>
          <div class="mobile-topbar-actions">
            {!pwa.isOnline ? (
              <span class="mobile-status-pill offline">Offline</span>
            ) : pwa.canInstall ? (
              <button type="button" class="mobile-install-pill" onClick={() => void pwa.promptInstall()}>
                Pasang
              </button>
            ) : null}
          </div>
        </header>

        <main class="main">
          <PwaBanners state={pwa} />
          {children}
        </main>
      </div>

      <nav class="mobile-tabbar" aria-label="Navigasi mobile">
        {mobilePrimaryNav.slice(0, 2).map((item) => (
          <Link
            key={item.href}
            href={item.href}
            class={isActive(item.href) ? 'mobile-tab active' : 'mobile-tab'}
            aria-current={isActive(item.href) ? 'page' : undefined}
          >
            <Icon name={item.icon} size={20} />
            <span>{item.label}</span>
          </Link>
        ))}

        <Link
          href="/composer"
          class={isActive('/composer') ? 'mobile-tab mobile-tab-create active' : 'mobile-tab mobile-tab-create'}
          aria-current={isActive('/composer') ? 'page' : undefined}
        >
          <span class="mobile-create-fab" aria-hidden="true">
            <Icon name="plus" size={22} strokeWidth={2.2} />
          </span>
          <span>Buat</span>
        </Link>

        {mobilePrimaryNav.slice(2).map((item) => (
          <Link
            key={item.href}
            href={item.href}
            class={isActive(item.href) ? 'mobile-tab active' : 'mobile-tab'}
            aria-current={isActive(item.href) ? 'page' : undefined}
          >
            <Icon name={item.icon} size={20} />
            <span>{item.label}</span>
          </Link>
        ))}

        <button
          type="button"
          class={moreOpen || isMoreRouteActive ? 'mobile-tab active' : 'mobile-tab'}
          aria-expanded={moreOpen}
          aria-controls="mobile-more-sheet"
          onClick={() => setMoreOpen((prev) => !prev)}
        >
          <Icon name="menu" size={20} />
          <span>Lainnya</span>
        </button>
      </nav>

      {moreOpen ? (
        <div
          class="mobile-sheet-backdrop"
          onClick={(e) => { if (e.target === e.currentTarget) setMoreOpen(false); }}
        >
          <section
            id="mobile-more-sheet"
            class="mobile-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Menu lainnya"
          >
            <div class="mobile-sheet-head">
              <strong>Menu lainnya</strong>
              <button
                type="button"
                class="mobile-sheet-close"
                aria-label="Tutup menu"
                onClick={() => setMoreOpen(false)}
              >
                <Icon name="close" size={18} />
              </button>
            </div>

            <div class="mobile-sheet-links">
              {mobileMoreNav.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  class={isActive(item.href) ? 'nav-link active' : 'nav-link'}
                  aria-current={isActive(item.href) ? 'page' : undefined}
                  onClick={() => setMoreOpen(false)}
                >
                  <span class="icon"><Icon name={item.icon} size={18} /></span>
                  <span>{item.label}</span>
                </Link>
              ))}
            </div>

            {pwa.canInstall ? (
              <button
                type="button"
                class="btn primary mobile-sheet-action"
                onClick={() => {
                  setMoreOpen(false);
                  void pwa.promptInstall();
                }}
              >
                <span class="icon"><Icon name="plus" size={17} /></span>
                <span>Pasang aplikasi Postinger</span>
              </button>
            ) : pwa.isIosInstallable ? (
              <div class="mobile-ios-tip">
                <span>Pasang di iPhone/iPad: ketuk <strong>Bagikan</strong> lalu pilih <strong>Tambah ke Layar Utama</strong>.</span>
                <button type="button" class="btn ghost" onClick={pwa.dismissInstall}>Tutup</button>
              </div>
            ) : null}

            <button
              type="button"
              class="btn ghost mobile-sheet-action"
              onClick={logout}
            >
              <span class="icon"><Icon name="logout" size={17} /></span>
              <span>Keluar</span>
            </button>
          </section>
        </div>
      ) : null}
    </div>
  );
}
