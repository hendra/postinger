# Postinger.id Website Refresh — AI Integrations & Full Feature Showcase

**Date:** 2026-12-07  
**Target Workspace:** `apps/website`  
**Status:** Draft (awaiting user approval)

---

## 1. Intent & Why

`apps/website` currently presents Postinger as an early 4-platform MVP scheduler (YouTube, Instagram, Facebook, TikTok; single media upload; basic queue). Since then, Postinger has shipped major capabilities that are invisible to visitors:

- **Built-in AI & Agentic AI Integrations:** AI Caption & Template Generator inside the dashboard, plus a full **MCP Server (`postinger-mcp`) with OAuth 2.1 PKCE** and **Workspace REST API (`/v1/api/*`)** compatible with Claude, ChatGPT, Cursor, Hermes, n8n, and custom AI agents.
- **6 Platforms:** Threads and Pinterest alongside YouTube, Instagram, Facebook, and TikTok.
- **Richer Publishing & Team Workflows:** Instagram/Pinterest carousels (up to 10 items), URL media import, Media Library, Bulk CSV import (up to 20 rows), Analytics, and Drafts + Team Approval (`draft` → `pending_approval` → `scheduled`).
- **Multi-Surface Ecosystem:** Installable PWA with Web Share Target, Chrome & Firefox Browser Extension, `@postinger/cli`, and Developer API Docs (`https://docs.postinger.id`).

**Primary Audience & Positioning:** Speak first to **creators and UMKM** with warm, effortless Indonesian copy ("simplicity first"), while naturally revealing **AI integrations** as the centerpiece and **teams, agencies, CLI, and API/MCP** as visitors scroll.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- Emphasize **AI integrations** (built-in AI Caption/Templates + MCP OAuth 2.1 & REST API for Claude, ChatGPT, Cursor, Hermes, n8n, and other AI clients/agents) as the signature differentiator.
- Update all website copy, stats, demo, comparison, pricing, and FAQs to reflect **all 6 platforms** and **all shipped features** accurately.
- Add **API Docs** link (`PUBLIC_API_DOCS_URL || "https://docs.postinger.id"`) in both **Header (`Navbar.astro`)** and **Footer (`Footer.astro`)**.
- Add **static installation info** for `@postinger/cli`, **Chrome Extension**, and **Firefox Extension** (ready to swap in store/download URLs once published).
- Preserve the existing visual identity: theme, layout rhythm, colors, and typography.

### Non-Goals
- Do **not** change the color palette (`#0B0B1A`, `#7C5CFF`, `#5B3DF5`, `#FF6B6B`, `#C6F24E`, `#F7F5FF`, `#E9E5FF`, `#E7E3FF`, `#5B5B72`), fonts (`Plus Jakarta Sans` + `Sora`), or overall landing page layout aesthetic.
- Do **not** invent unshipped features, fake pricing tiers, or live download links for unpublished CLI binaries / browser store listings.
- Do **not** modify blog posts (`apps/website/src/pages/blog/*`) or legal pages (`kebijakan-privasi`, `syarat-ketentuan`, `penghapusan-data`).

### Anti-Goals
- Turning the homepage into a developer-only wall of jargon that alienates UMKM/creators.
- Overwriting existing CSS tokens or introducing a different UI style.

---

## 3. Approaches Considered

| Approach | Summary | Trade-offs |
|---|---|---|
| **A. Progressive-Disclosure Landing Refresh (Selected)** | Keep `/` as a single fast-scanning page; upgrade Hero, Announcement, Marquee, Features, Demo, Comparison, Pricing, FAQ, Navbar, and Footer; add a dedicated **AI Integrations** centerpiece section and **Ekosistem & Install** cards inside the existing visual system. | Zero click friction; creators see simplicity first and power users/devs see AI, CLI, extensions, and API Docs link cleanly. |
| B. Lean Homepage + `/fitur` & `/ekosistem` Subpages | Split deep features onto separate Astro pages. | Splits the story across clicks; visitors on `/` miss AI/MCP/team features. |
| C. Persona-Tabbed Landing Page | Switcher tabs for Creator / Team / Dev. | Hides 2/3 of capabilities behind tabs; worse for scannability and SEO. |

---

## 4. Constraints & Design System Preservation

- **Colors (unchanged):** `#0B0B1A` (ink), `#7C5CFF` (violet), `#5B3DF5` (violet-deep), `#FF6B6B` (coral), `#C6F24E` (lime), `#F7F5FF` (cream), `#E9E5FF` (lavender), `#E7E3FF` (line), `#5B5B72` (muted), `#FFFFFF` (paper).
- **Fonts (unchanged):** `Sora` (`font-display`) for headings/numbers, `Plus Jakarta Sans` (`font-sans`) for body/UI.
- **Responsive & Accessibility:** Keep existing mobile menu, keyboard-accessible tabs (`landing.ts`), `prefers-reduced-motion`, and clean contrast.
- **API Docs URL:** Read `import.meta.env.PUBLIC_API_DOCS_URL || "https://docs.postinger.id"`.
- **Static Install Info:** Display clear static install/status info for `@postinger/cli`, Chrome Extension, and Firefox Extension (marked "Segera di Store / Rilis Publik" or static command/notes without broken `404` download links).

---

## 5. Architecture & Section-by-Section Changes

1. **`apps/website/src/data/site.ts`**
   - Update `navLinks`: `Fitur`, `AI & MCP`, `Cara Kerja`, `Harga`, `FAQ` (plus `API Docs` link in `Navbar.astro`).
   - Update `stats`: `6` platform didukung, `3` akun per platform (Gratis), `0` batas bulanan jadwal, `13` tools MCP untuk AI agent (or `3` zona waktu Indonesia).
   - Update `heroWeek` & `demoCalendar` & `demoQueue`: include Threads & Pinterest, plus `Draft` / `Menunggu Approval` / `Terjadwal` / `Terbit` statuses.
   - Add structured data for:
     - `aiIntegrations` (Built-in AI Caption & Template + MCP OAuth 2.1 + REST API; supported clients: Claude, ChatGPT, Cursor, Hermes, n8n, and other MCP/API agents).
     - `features` (6 platforms, Carousel up to 10 items + URL import, Bulk CSV 20 rows, Drafts & Team Approval, Analytics & Media Library, WIB/WITA/WIT + OAuth).
     - `ecosystemApps` (PWA + Web Share Target, Chrome Extension, Firefox Extension, `@postinger/cli` with static install info & status).
   - Update `comparison`, `plans`, and `faqs` to match 6 platforms, AI, MCP, team approval, and real free-tier daily publish limits (`YouTube 2, Instagram 5, Facebook 5, TikTok 3, Threads 5, Pinterest 5`).

2. **`apps/website/src/components/Announcement.astro`**
   - Update banner from 4-platform MVP to highlight **6 platform + Integrasi AI & MCP** (`Claude, ChatGPT, Cursor, n8n, & lainnya`).

3. **`apps/website/src/components/Navbar.astro` & `Footer.astro`**
   - Add **API Docs** link (`PUBLIC_API_DOCS_URL || "https://docs.postinger.id"`) in both desktop/mobile navbar and Footer ("Produk" or "Developer" column).

4. **`apps/website/src/components/Hero.astro` & `Marquee.astro`**
   - Creator/UMKM-first headline & subcopy highlighting **6 platform** and **AI**: easy scheduling + AI caption/agent support.
   - Update `Marquee.astro` / `logos` with all 6 platforms (`YouTube`, `Instagram`, `Facebook`, `TikTok`, `Threads`, `Pinterest`) + `AI Caption`, `MCP OAuth 2.1`, `WIB/WITA/WIT`.

5. **New Component: `apps/website/src/components/AiIntegrations.astro`** (placed right after `Marquee` or inside the top showcase flow, using the existing `#0B0B1A` dark-surface + `#7C5CFF` / `#C6F24E` card styling)
   - **Left card — AI di Dalam Dashboard:** Generate caption & template konten (Bahasa Indonesia & Inggris, 4 gaya bahasa: santai, profesional, promosi, informatif, lengkap dengan hashtag).
   - **Right card — Hubungkan AI Client & Agent (MCP + OAuth 2.1 & REST API):** Explicitly list **Claude, ChatGPT, Cursor, Hermes, n8n, dan AI agent lainnya**. Explain in plain language what AI can do for you: cek kalender konten, lihat analitik, import media dari URL, buat draft, ajukan approval tim, hingga jadwalkan posting ke 6 platform—aman lewat OAuth 2.1. Includes CTA to `API Docs`.

6. **`apps/website/src/components/Features.astro`**
   - Keep the existing clean card grid style; expand to cover all new user-facing & team features (6 Platform, Carousel 10 item + Import URL, Draft & Team Approval, Bulk CSV 20 baris, Analitik & Media Library, OAuth Resmi & WIB/WITA/WIT).
   - Add a clean **Ekosistem & Aplikasi** subsection (or `Ecosystem.astro` component) with 4 cards matching the existing border/radius style:
     - **PWA & Web Share Target** (installable di HP/desktop, share langsung dari galeri/browser)
     - **Ekstensi Chrome** (static info: simpan & jadwalkan dari halaman web, link store segera hadir)
     - **Ekstensi Firefox** (static info: simpan & jadwalkan dari halaman web, link add-on segera hadir)
     - **Postinger CLI (`@postinger/cli`)** (static info: login OAuth 2.1, kelola draft/approval/jadwal dari terminal, panduan rilis segera hadir)

7. **`apps/website/src/components/Demo.astro`**
   - Expand existing 2-tab demo (`Kalender`, `Status`) to include a 3rd tab: **`AI & MCP`** (showing a realistic prompt -> MCP action -> scheduled/draft result) and update `Status` tab to show `Menunggu Approval` & `Draft` alongside `Terjadwal` & `Terbit`, plus Threads & Pinterest in `Kalender`.
   - Ensure `apps/website/src/scripts/landing.ts` supports 3 tabs cleanly (check if tab logic is generic or hardcoded to 2 tabs).

8. **`apps/website/src/components/HowItWorks.astro`, `Comparison.astro`, `Pricing.astro`, `Faq.astro`, `FinalCta.astro`, `Layout.astro`**
   - Update copy & metadata (`Layout.astro` description) to reflect 6 platforms, AI integrations, team approval, and accurate limits.

---

## 6. Verification Plan

1. Run `bun run typecheck` and `bun run build -w @postinger/website` (or root `bun run build`) to ensure Astro + TypeScript compile cleanly with zero errors.
2. Start `apps/website` dev/preview server and inspect rendered HTML / responsive layout / interactive 3-tab demo and mobile menu.
3. Verify all links (including `API Docs` in header & footer, `/harga`, `/blog`, `app.postinger.id`) and confirm no broken assets or unapproved theme/color/font changes.
