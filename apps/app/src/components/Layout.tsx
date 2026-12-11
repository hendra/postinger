import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import useSWR from 'swr';
import { Link, useLocation } from 'wouter-preact';
import { api } from '../lib/api';
import { supabase } from '../lib/supabase';
import type { MeResponse } from '../lib/types';
import { usePwaState } from '../pwa/usePwaState';
import { Icon } from './Icon';
import { PwaBanners } from './PwaBanners';
import {
  formatShellIdentity,
  mobileMoreNav,
  mobilePrimaryNav,
  publishingNav,
  workspaceNav,
  type NavItem,
} from './navigation';

export { formatShellIdentity, mobileMoreNav, mobilePrimaryNav, publishingNav, workspaceNav } from './navigation';

export function Layout({ children }: { children: ComponentChildren }) {
  const [loc] = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);
  const pwa = usePwaState();
  const { data: meData } = useSWR('/v1/me', (p) => api<MeResponse>(p));
  const identity = formatShellIdentity(meData);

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
        <div class="sidebar-top">
          <Link href="/" class="brand">
            <svg class="brand-logo" width="28" height="28" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
              <rect width="32" height="32" rx="9" fill="#6D5EFc" />
              <path d="M18 5 8 18h6l-1 9 10-13h-6z" fill="#fff" />
            </svg>
            <span class="brand-text">Postinger<span>.id</span></span>
          </Link>
        </div>

        <div class="sidebar-workspace">
          <div class="sidebar-workspace-label">Workspace Aktif</div>
          <div class="sidebar-workspace-name" title={identity.workspaceName}>{identity.workspaceName}</div>
          <div class="sidebar-workspace-meta">
            <span class="badge">{identity.roleLabel}</span>
            <Link href="/composer" class="sidebar-quick-new">
              <Icon name="plus" size={13} />
              <span>Baru</span>
            </Link>
          </div>
        </div>

        <nav aria-label="Navigasi utama" class="sidebar-nav">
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
          {pwa.canInstall ? (
            <button type="button" class="sidebar-install" onClick={() => void pwa.promptInstall()}>
              <span class="sidebar-install-icon"><Icon name="plus" size={17} /></span>
              <span class="sidebar-install-copy">
                <strong>Pasang aplikasi</strong>
                <small>Akses cepat dari perangkat Anda</small>
              </span>
              <Icon name="chevron-right" size={16} />
            </button>
          ) : null}
          <div class="sidebar-account">
            <div class="sidebar-user">
              <span class="sidebar-user-avatar" aria-hidden="true">{identity.userName.charAt(0).toLocaleUpperCase()}</span>
              <span class="sidebar-user-details">
                <span class="sidebar-user-name">{identity.userName}</span>
                {identity.userEmail ? <span class="sidebar-user-email">{identity.userEmail}</span> : null}
              </span>
            </div>
            <button type="button" class="btn ghost sidebar-logout" onClick={logout}>
              <span class="icon"><Icon name="logout" size={16} /></span>
              <span>Keluar akun</span>
            </button>
          </div>
        </div>
      </aside>

      <div class="shell-body">
        <header class="topbar">
          <div class="topbar-left">
            <div class="topbar-title">{identity.workspaceName}</div>
            <div class="topbar-sub">Social Workspace · {identity.timezone}</div>
          </div>
          <div class="topbar-right">
            {!pwa.isOnline ? <span class="badge warn">Offline</span> : null}
            <span class="badge muted">{identity.roleLabel}</span>
            <Link href="/composer" class="btn primary topbar-cta">
              <span class="icon"><Icon name="plus" size={15} /></span>
              <span>Buat post</span>
            </Link>
          </div>
        </header>

        <header class="mobile-topbar">
          <Link href="/" class="brand">
            <svg class="brand-logo" width="26" height="26" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
              <rect width="32" height="32" rx="9" fill="#6D5EFc" />
              <path d="M18 5 8 18h6l-1 9 10-13h-6z" fill="#fff" />
            </svg>
            <span class="brand-text">Postinger<span>.id</span></span>
          </Link>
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
          {meData?.workspace?.isReadOnly ? (
            <div class="alert warn" style="margin-bottom:16px" role="status">
              Workspace ini hanya dapat dibaca karena melebihi batas paket. Hapus workspace berlebih atau tingkatkan paket untuk mengaktifkan kembali.
            </div>
          ) : null}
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
