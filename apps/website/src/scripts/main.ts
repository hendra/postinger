/**
 * Progressive enhancement for the static page.
 * Everything below is optional: content renders without JS, and the FAQ
 * (native <details>) and pricing toggle styling are CSS-driven.
 */

const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) =>
  root.querySelector<T>(sel);
const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) =>
  Array.from(root.querySelectorAll<T>(sel));

const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ------------------------------------------------------------------ */
/* Mobile menu                                                         */
/* ------------------------------------------------------------------ */
const menuBtn = $<HTMLButtonElement>("#menu-btn");
const menu = $("#mobile-menu");
const iconOpen = menuBtn ? $("[data-icon-open]", menuBtn) : null;
const iconClose = menuBtn ? $("[data-icon-close]", menuBtn) : null;

function setMenu(open: boolean) {
  if (!menuBtn || !menu) return;
  menu.classList.toggle("hidden", !open);
  menuBtn.setAttribute("aria-expanded", String(open));
  menuBtn.setAttribute("aria-label", open ? "Tutup menu" : "Buka menu");
  iconOpen?.classList.toggle("hidden", open);
  iconClose?.classList.toggle("hidden", !open);
}

menuBtn?.addEventListener("click", () => setMenu(menuBtn.getAttribute("aria-expanded") !== "true"));
$$("[data-close-menu]").forEach((el) => el.addEventListener("click", () => setMenu(false)));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && menuBtn?.getAttribute("aria-expanded") === "true") {
    setMenu(false);
    menuBtn.focus();
  }
});

/* ------------------------------------------------------------------ */
/* Scroll to signup + focus the email field                            */
/* ------------------------------------------------------------------ */
const emailInput = $<HTMLInputElement>("#cta-email");

$$("[data-scroll-signup]").forEach((el) =>
  el.addEventListener("click", (e) => {
    e.preventDefault();
    setMenu(false);
    document.getElementById("mulai")?.scrollIntoView({ behavior: prefersReducedMotion ? "auto" : "smooth" });
    window.setTimeout(() => emailInput?.focus({ preventScroll: true }), 650);
  }),
);

/* ------------------------------------------------------------------ */
/* Auth-aware navigation (cross-origin session bridge)                 */
/* ------------------------------------------------------------------ */
// postinger.id cannot read the app origin's Supabase session, so the navbar
// embeds app.postinger.id/session-bridge in a hidden iframe. The bridge posts
// back only a boolean, and only to the app's own origin. Until that message
// arrives the server-rendered anonymous nav stays untouched.
const sessionBridge = $<HTMLIFrameElement>("[data-session-bridge]");
if (sessionBridge) {
  const appOrigin = new URL(sessionBridge.src, window.location.href).origin;
  const anonymousItems = $$("[data-auth-anonymous]");
  const authenticatedItems = $$("[data-auth-authenticated]");

  const applyAuthState = (authenticated: boolean) => {
    anonymousItems.forEach((el) => {
      el.hidden = authenticated;
    });
    authenticatedItems.forEach((el) => {
      el.hidden = !authenticated;
    });
  };

  window.addEventListener("message", (event) => {
    if (event.origin !== appOrigin) return;
    if (event.source !== sessionBridge.contentWindow) return;

    const data = event.data as { type?: unknown; authenticated?: unknown } | null;
    if (!data || data.type !== "postinger:session") return;
    if (typeof data.authenticated !== "boolean") return;

    applyAuthState(data.authenticated);
  });
}

/* ------------------------------------------------------------------ */
/* Demo tabs                                                           */
/* ------------------------------------------------------------------ */
const tabList = $("[data-demo-tabs]");
if (tabList) {
  const tabs = $$<HTMLButtonElement>("[data-tab]", tabList);
  const panels = $$("[data-panel]");
  const ACTIVE = ["bg-white", "text-[#0B0B1A]"];
  const INACTIVE = ["text-white/70", "hover:text-white"];

  const select = (id: string, focus = false) => {
    tabs.forEach((tab) => {
      const on = tab.dataset.tab === id;
      tab.setAttribute("aria-selected", String(on));
      tab.tabIndex = on ? 0 : -1;
      tab.classList.remove(...(on ? INACTIVE : ACTIVE));
      tab.classList.add(...(on ? ACTIVE : INACTIVE));
      if (on && focus) tab.focus();
    });
    // Toggling `hidden` also restarts the bar-grow animation in each panel.
    panels.forEach((panel) => {
      panel.hidden = panel.dataset.panel !== id;
    });
  };

  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => select(tab.dataset.tab ?? ""));
    tab.addEventListener("keydown", (e) => {
      const last = tabs.length - 1;
      const next =
        e.key === "ArrowRight" ? (i === last ? 0 : i + 1)
        : e.key === "ArrowLeft" ? (i === 0 ? last : i - 1)
        : e.key === "Home" ? 0
        : e.key === "End" ? last
        : -1;
      if (next < 0) return;
      e.preventDefault();
      select(tabs[next].dataset.tab ?? "", true);
    });
  });
}

/* ------------------------------------------------------------------ */
/* Pricing: monthly / yearly (styling is driven by data-yearly in CSS)  */
/* ------------------------------------------------------------------ */
const pricing = $("#harga");
const billingSwitch = $<HTMLButtonElement>("#billing-switch");
billingSwitch?.addEventListener("click", () => {
  if (!pricing) return;
  const yearly = pricing.dataset.yearly !== "true";
  pricing.dataset.yearly = String(yearly);
  billingSwitch.setAttribute("aria-checked", String(yearly));
});

/* ------------------------------------------------------------------ */
/* Animated stat counters                                              */
/* ------------------------------------------------------------------ */
if (!prefersReducedMotion && "IntersectionObserver" in window) {
  $$("[data-stat]").forEach((stat) => {
    const num = $("[data-count]", stat);
    if (!num) return;
    const target = Number(num.dataset.value);
    const decimals = Number(num.dataset.decimals ?? 0);
    const fmt = (n: number) => n.toFixed(decimals).replace(".", ",");

    num.textContent = fmt(0);

    const obs = new IntersectionObserver(
      (entries) => {
        if (!entries[0]?.isIntersecting) return;
        obs.disconnect();
        const start = performance.now();
        const tick = (now: number) => {
          const p = Math.min(1, (now - start) / 1400);
          const eased = 1 - Math.pow(1 - p, 3);
          num.textContent = fmt(target * eased);
          if (p < 1) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      },
      { threshold: 0.35 },
    );
    obs.observe(stat);
  });
}

/* ------------------------------------------------------------------ */
/* Email signup                                                        */
/* ------------------------------------------------------------------ */
const API_URL = (import.meta.env.PUBLIC_API_URL || "https://api.postinger.id").replace(/\/$/, "");

const form = $<HTMLFormElement>("#signup-form");
const submitBtn = $<HTMLButtonElement>("#signup-submit");
const submitLabel = submitBtn ? $("[data-label]", submitBtn) : null;
const msgEl = $("#form-msg");

const MSG_OK = "mx-auto mt-4 max-w-lg rounded-2xl px-4 py-3 text-sm font-semibold bg-[#C6F24E] text-[#0B0B1A]";
const MSG_ERR = "mx-auto mt-4 max-w-lg rounded-2xl px-4 py-3 text-sm font-semibold bg-white text-[#B42318]";

function showMessage(type: "ok" | "error", text: string) {
  if (!msgEl) return;
  msgEl.className = type === "ok" ? MSG_OK : MSG_ERR;
  msgEl.setAttribute("role", type === "ok" ? "status" : "alert");
  msgEl.textContent = text;
  msgEl.hidden = false;
}

form?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!emailInput || !submitBtn) return;

  const clean = emailInput.value.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
    showMessage("error", "Masukkan alamat email yang valid, ya.");
    return;
  }

  submitBtn.disabled = true;
  if (submitLabel) submitLabel.textContent = "Menyimpan…";
  if (msgEl) msgEl.hidden = true;

  try {
    const res = await fetch(`${API_URL}/v1/subscribe`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: clean }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(payload?.error || "Belum tersimpan. Coba lagi sebentar lagi.");
    emailInput.value = "";
    showMessage("ok", payload?.message || "Tersimpan! Cek email kamu untuk info selanjutnya.");
  } catch (err) {
    showMessage("error", err instanceof Error ? err.message : "Belum tersimpan. Coba lagi sebentar lagi.");
  } finally {
    submitBtn.disabled = false;
    if (submitLabel) submitLabel.textContent = "Mulai Gratis";
  }
});
