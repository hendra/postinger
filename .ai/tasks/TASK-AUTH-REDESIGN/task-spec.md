# Task Specification: TASK-AUTH-REDESIGN — Auth Pages Redesign (`signin`, `signup`, `forgot-password`)

- **Author**: Antigravity (Architect / Planner)
- **Status**: APPROVED
- **Affected Workspaces**: `@postinger/app`
- **Requires Plan Review**: No (frontend UI-only change; preserves all existing Supabase auth, redirect, and route-guard behavior)

---

## 1. Problem & Requirements

### Current State
- `apps/app` currently renders `SignIn`, `SignUp`, and `ForgotPassword` inside a single-column centered `440px` card (`AuthShell.tsx` + `.auth-*` rules in `apps/app/src/styles.css`).
- Visually, `apps/app` uses `Inter` and `--primary: #6D5EFc`, creating a noticeable brand disconnect from `apps/website` (`apps/website/src/styles/global.css`), which uses `Sora` (display) + `Plus Jakarta Sans` (body), `#7C5CFF` (primary violet), `#0B0B1A` (ink), `#F7F5FF` (soft lavender-cream), `#C6F24E` (lime accent), and the lightning-bolt SVG brand mark (`apps/app/public/favicon.svg`).
- UX gaps compared to the approved reference (`https://app.servisac.id/login`) and social-media SaaS best practices:
  1. **Desktop dead space & missing value proposition:** Single-column layout wastes desktop viewport width and misses the chance to reinforce Postinger's multi-channel publishing workflow and security trust signals.
  2. **Missing form ergonomics:** No segmented `Masuk | Daftar` switcher inside the card, no password visibility toggle (`show/hide`), no leading input icons (`mail`, `lock`), and `Lupa password?` sits below the password input rather than inline with the Password label.
  3. **Incomplete recovery & onboarding cues:** `SignUp` lacks a concise Terms & Privacy Policy notice (`syarat-ketentuan` / `kebijakan-privasi` on `postinger.id`); `ForgotPassword` lacks a clear post-submit state showing the target email and recovery next steps.

### Design Direction & Approaches Considered
- **Pendekatan A — Branded 50/50 Split-Screen (Approved):** Adopt `app.servisac.id/login`'s 50/50 split-screen architecture on desktop (`>= 1024px`) while unifying visual tokens with `apps/website` (`Sora` + `Plus Jakarta Sans`, `#7C5CFF`, `#0B0B1A`, `#F7F5FF`, `#C6F24E` accent). Preserves 100% of existing auth logic and `apps/app` dashboard styles.
- **Pendekatan B — Enhanced Single-Column Card (Rejected):** Keeps single-column `440px` layout with minor form tweaks; leaves desktop empty and misses the trust/value-prop panel.

---

## 2. Scope

### In Scope
- Redesign `AuthShell.tsx`, `SignIn.tsx`, `SignUp.tsx`, `ForgotPassword.tsx`, and `.auth-*` styles in `apps/app/src/styles.css`.
- Add `Sora` and `Plus Jakarta Sans` font loading + `#7C5CFF` `theme-color` in `apps/app/index.html`.
- Add small inline SVG icon components (`AuthIcons.tsx`) and a reusable `PasswordInput.tsx` component (with show/hide toggle) in `apps/app/src/components/`.
- Preserve Indonesian (`id`) copywriting, accessibility (`aria-live`, `aria-label`, `focus-visible`), and mobile responsiveness (`375px` up to `1440px+`).

### Out of Scope
- `apps/admin/src/pages/SignIn.tsx` (internal admin login; intentionally separate).
- `apps/app/src/pages/AuthCallback.tsx`, `SignOut.tsx`, `SessionBridge.tsx`, `OAuthAuthorize.tsx`.
- Dashboard internal pages (`Dashboard`, `Composer`, `Calendar`, etc.) and their existing CSS tokens.
- Backend API (`apps/api`), database migrations (`packages/db`), or shared schemas (`packages/shared`).

---

## 3. Technical Design

### Shared Contracts (`packages/shared`)
- None.

### Database & RLS (`packages/db`)
- None.

### API (`apps/api`)
- None.

### Frontend (`apps/app`)

#### A. Design Tokens (Scoped to `.auth-page` so dashboard styles remain untouched)
- `--auth-bg-left: #F7F5FF` (soft lavender-cream matching `apps/website`)
- `--auth-bg-right: #FAFAFE` (crisp off-white)
- `--auth-surface: #FFFFFF`
- `--auth-ink: #0B0B1A`
- `--auth-muted: #5B5B72`
- `--auth-primary: #7C5CFF` (hover/active `#5B3DF5`)
- `--auth-lime: #C6F24E` (subtle status/highlight pill on left panel only)
- `--auth-line: #E7E3FF`
- `--auth-line-strong: #D9D1FF`
- `--auth-icon-bg: #F2F0FF`
- Typography:
  - Display headings (`h1`, brand wordmark): `'Sora', 'Plus Jakarta Sans', system-ui, sans-serif`, tight tracking (`-0.025em` to `-0.03em`).
  - Body, labels, inputs, buttons: `'Plus Jakarta Sans', Inter, system-ui, sans-serif`.

#### B. Layout Architecture (`AuthShell.tsx`)
```text
Desktop (>= 1024px): 50/50 split-screen (min-height: 100dvh, grid-template-columns: 1fr 1fr)
+----------------------------------+----------------------------------+
| <aside class="auth-showcase">    | <main class="auth-stage">        |
| 1. Top: Brand link to SITE_URL   |   (Mobile <1024px: compact       |
|    [⚡] Postinger.id             |    centered brand lockup above)  |
| 2. Hero:                         |   <section class="auth-card">    |
|    "Jadwalkan sekali, terbit     |     [Masuk | Daftar] (optional)  |
|     serentak di semua kanal."    |     <h1>Title</h1>               |
|    Subcopy (creator & UMKM)      |     <p>Subtitle</p>              |
| 3. 2x2 Workflow Grid:            |     {children}                   |
|    - Multi-Platform              |     {footer}                     |
|    - Kalender & Antrean          |   </section>                     |
|    - Media Library               |   <- Kembali ke Beranda          |
|    - Analitik Ringkas            | </main>                          |
| 4. Bottom: © 2026 Postinger.id   |                                  |
|    + [🛡] Akses aman Supabase    |                                  |
+----------------------------------+----------------------------------+
```
- **AuthSwitcher prop (`mode?: 'signin' | 'signup'`):**
  - Rendered inside `.auth-card` on `SignIn` (`mode="signin"`) and `SignUp` (`mode="signup"`) as a segmented control (`grid-template-columns: 1fr 1fr`, pill container `#F3F1FA`, active tab `#FFFFFF` with subtle shadow and `font-weight: 700`).
  - Omitted on `ForgotPassword` so the recovery flow stays single-purpose.
  - Both tabs preserve `?redirect=...` query parameter if present on `/signin` so switching between `Masuk` and `Daftar` does not drop the post-auth redirect target.

#### C. Page-by-Page Specifications
1. **`SignIn.tsx`**
   - Heading: `"Selamat datang kembali"`, Subtitle: `"Masuk untuk mengelola jadwal dan postinganmu."`
   - Email field: leading mail icon, `type="email"`, `autocomplete="email"`, `inputmode="email"`, placeholder `"nama@bisnis.id"`.
   - Password field: label row has `"Password *"` on the left and `<Link href="/forgot-password" class="auth-link">Lupa password?</Link>` on the right; uses `PasswordInput` (`autocomplete="current-password"`, placeholder `"Masukkan password"`).
   - Primary button: full-width `#7C5CFF` button `"Masuk"` with trailing arrow icon (`"Memproses..."` while `loading`).
   - Divider: horizontal rule with centered `"atau"`.
   - Google OAuth button: full-width white outlined button with `GoogleMark` + `"Lanjutkan dengan Google"`.
   - Card footer: `"Belum punya akun? "` + `<Link href="/signup">Daftar gratis</Link>`.
   - Below card: `<a href={SITE_URL} class="auth-back-link">← Kembali ke Beranda</a>`.

2. **`SignUp.tsx`**
   - Heading: `"Buat akun gratis"`, Subtitle: `"Mulai jadwalkan konten ke semua kanal dalam hitungan menit."`
   - Email field: leading mail icon, `placeholder="nama@bisnis.id"`.
   - Password field: `PasswordInput` (`name="new-password"`, `autocomplete="new-password"`, `minLength={8}`, placeholder `"Minimal 8 karakter"`, hint `"Minimal 8 karakter."`).
   - Primary button: `"Daftar Gratis"` (`"Memproses..."` while `loading`).
   - Divider `"atau"` + Google OAuth button `"Daftar dengan Google"`.
   - Legal microcopy (12px muted): `"Dengan mendaftar, kamu menyetujui Syarat & Ketentuan serta Kebijakan Privasi Postinger.id."` linking to `${SITE_URL}/syarat-ketentuan` and `${SITE_URL}/kebijakan-privasi`.
   - Success state (`ok === true`): Clear status card/alert `"Cek inbox email kamu"` explaining that a confirmation link was sent to `email.trim()`, with a link back to `/signin`.
   - Card footer: `"Sudah punya akun? "` + `<Link href="/signin">Masuk</Link>`.

3. **`ForgotPassword.tsx`**
   - `AuthShell` without `authMode` switcher.
   - Heading: `"Lupa password?"`, Subtitle: `"Masukkan email akunmu. Kami akan kirim tautan untuk membuat password baru."`
   - Email field: leading mail icon, `placeholder="nama@bisnis.id"`.
   - Primary button: `"Kirim tautan reset"` (`"Mengirim..."` while `loading`).
   - Success state (`ok === true`): Clear status alert confirming reset link dispatch to `email.trim()` (preserving Supabase's non-enumerating semantics: `"Jika email terdaftar, tautan reset password sudah dikirim ke ..."`), plus a `"Kembali ke halaman masuk"` link/button.
   - Card footer: `<Link href="/signin">← Kembali ke halaman masuk</Link>`.

#### D. Components to Create / Update
- `apps/app/index.html` — add Google Fonts `<link>` for `Sora:wght@600;700;800` and `Plus+Jakarta+Sans:wght@400;500;600;700`, and `<meta name="theme-color" content="#7C5CFF" />`.
- `apps/app/src/components/AuthIcons.tsx` — crisp `16×16` / `20×20` inline SVG icons (no external icon package needed).
- `apps/app/src/components/PasswordInput.tsx` — input wrapper with leading lock icon + trailing eye/eye-off toggle button (`type="button"`, `aria-label` toggles between `"Tampilkan password"` and `"Sembunyikan password"`, `aria-pressed={visible}`).
- `apps/app/src/components/AuthShell.tsx` — 50/50 split-screen shell, mobile brand header, optional `Masuk | Daftar` switcher, and back-to-home link.
- `apps/app/src/pages/SignIn.tsx`, `SignUp.tsx`, `ForgotPassword.tsx` — updated forms and copy.
- `apps/app/src/styles.css` — updated `.auth-*` styles with responsive rules (`< 1024px` single-column, `>= 1024px` split-screen, `prefers-reduced-motion: reduce` respected).

---

## 4. Risks, Edge Cases & Security Invariants

- **Auth & Redirect Invariants:** Must keep `performPasswordSignIn`, `getPostAuthTarget`, `PublicOnlyRoute`, and `supabase.auth` calls unchanged. Switching between `Masuk` and `Daftar` tabs should preserve `window.location.search` (e.g., `?redirect=/composer`) when present.
- **Password Toggle Accessibility & Form Submission:** The show/hide toggle button MUST have `type="button"` so pressing Enter inside the password field submits the form rather than toggling visibility.
- **Account Enumeration:** `ForgotPassword` success copy must remain non-enumerating (`"Jika email terdaftar..."`).
- **CSS Isolation:** All new tokens and layout classes must be scoped under `.auth-page` / `.auth-*` so authenticated dashboard routes and `.field` styles in `Composer` remain unaffected.
- **Mobile Overflow:** Ensure `375px` viewports have zero horizontal overflow (`min-width: 0` on grid children, `max-width: 440px` fluid card).

---

## 5. Acceptance Criteria

1. [ ] Desktop (`>= 1024px`) renders a balanced 50/50 split-screen on `/signin`, `/signup`, and `/forgot-password` with Postinger's `#7C5CFF` / `#F7F5FF` / `#0B0B1A` palette and `Sora` + `Plus Jakarta Sans` typography.
2. [ ] Mobile/tablet (`< 1024px`) hides the left showcase panel, displays a compact centered `Postinger.id` logo lockup above the card, and renders cleanly down to `375px` without horizontal overflow.
3. [ ] `SignIn` and `SignUp` display the segmented `Masuk | Daftar` switcher inside the card; `ForgotPassword` omits it.
4. [ ] Password fields on `SignIn` and `SignUp` include a working show/hide toggle (`type="button"`) with dynamic `aria-label` and `aria-pressed`.
5. [ ] `Lupa password?` on `SignIn` is aligned with the Password label row; `SignUp` displays links to `Syarat & Ketentuan` and `Kebijakan Privasi`.
6. [ ] Existing `performPasswordSignIn` (`?redirect=` preservation), Google OAuth, `signUp`, and `resetPasswordForEmail` flows work identically to before.

---

## 6. Verification Plan

- `bun run test -w @postinger/app` (verifies `auth-gate.test.ts`, `redirect.test.ts`, and all app unit tests pass)
- `bun run typecheck -w @postinger/app`
- `bun run build -w @postinger/app`
- Visual verification at `1440×900` and `375×812` on `/signin`, `/signup`, and `/forgot-password` (checking keyboard focus, password toggle, and error/success alert states).
