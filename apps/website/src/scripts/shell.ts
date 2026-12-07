/**
 * Global shell enhancements loaded on every page:
 * mobile navigation drawer and cross-origin auth session bridge.
 */

const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) =>
  root.querySelector<T>(sel);
const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) =>
  Array.from(root.querySelectorAll<T>(sel));

/* ------------------------------------------------------------------ */
/* Mobile menu                                                         */
/* ------------------------------------------------------------------ */
const menuBtn = $<HTMLButtonElement>('#menu-btn');
const menu = $('#mobile-menu');
const iconOpen = menuBtn ? $('[data-icon-open]', menuBtn) : null;
const iconClose = menuBtn ? $('[data-icon-close]', menuBtn) : null;

export function setMenu(open: boolean) {
  if (!menuBtn || !menu) return;
  menu.classList.toggle('hidden', !open);
  menuBtn.setAttribute('aria-expanded', String(open));
  menuBtn.setAttribute('aria-label', open ? 'Tutup menu' : 'Buka menu');
  iconOpen?.classList.toggle('hidden', open);
  iconClose?.classList.toggle('hidden', !open);
}

menuBtn?.addEventListener('click', () => setMenu(menuBtn.getAttribute('aria-expanded') !== 'true'));
$$('[data-close-menu]').forEach((el) => el.addEventListener('click', () => setMenu(false)));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && menuBtn?.getAttribute('aria-expanded') === 'true') {
    setMenu(false);
    menuBtn.focus();
  }
});

/* ------------------------------------------------------------------ */
/* Auth-aware navigation (cross-origin session bridge)                 */
/* ------------------------------------------------------------------ */
// postinger.id cannot read the app origin's Supabase session, so the navbar
// embeds app.postinger.id/session-bridge in a hidden iframe. The bridge posts
// back only a boolean, and only to the app's own origin. Until that message
// arrives the server-rendered anonymous nav stays untouched.
const sessionBridge = $<HTMLIFrameElement>('[data-session-bridge]');
if (sessionBridge) {
  const appOrigin = new URL(sessionBridge.src, window.location.href).origin;
  const anonymousItems = $$('[data-auth-anonymous]');
  const authenticatedItems = $$('[data-auth-authenticated]');

  const applyAuthState = (authenticated: boolean) => {
    anonymousItems.forEach((el) => {
      el.hidden = authenticated;
    });
    authenticatedItems.forEach((el) => {
      el.hidden = !authenticated;
    });
  };

  window.addEventListener('message', (event) => {
    if (event.origin !== appOrigin) return;
    if (event.source !== sessionBridge.contentWindow) return;

    const data = event.data as { type?: unknown; authenticated?: unknown } | null;
    if (!data || data.type !== 'postinger:session') return;
    if (typeof data.authenticated !== 'boolean') return;

    applyAuthState(data.authenticated);
  });
}
