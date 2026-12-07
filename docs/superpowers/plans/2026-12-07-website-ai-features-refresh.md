# Postinger.id Website Refresh — AI Integrations & Full Feature Showcase Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Update `apps/website` to showcase AI integrations (built-in AI Caption/Templates + MCP OAuth 2.1 + REST API for Claude, ChatGPT, Cursor, Hermes, n8n, etc.) and all shipped Postinger features (6 platforms, carousels, URL media import, Bulk CSV, Drafts & Team Approval, Analytics, PWA, Chrome/Firefox extensions, CLI) while preserving the existing theme, layout, colors, and fonts.

**Architecture:** All structured copy, platform data, AI integration data, ecosystem install info, pricing, comparison, and FAQs live in `apps/website/src/data/site.ts`. Existing Astro components (`Navbar`, `Footer`, `Announcement`, `Hero`, `Marquee`, `Features`, `Demo`, `HowItWorks`, `Comparison`, `Pricing`, `Faq`, `FinalCta`, `Layout`) are updated in place using the existing Tailwind v4 design tokens, plus a new `AiIntegrations.astro` section and `Ecosystem.astro` section wired into `apps/website/src/pages/index.astro`.

**Tech Stack:** Astro 5 (`@postinger/website`), Tailwind CSS v4, `@lucide/astro`, TypeScript (`astro check`).

**Spec:** [2026-12-07-website-ai-features-refresh-design.md](../../specs/2026-12-07-website-ai-features-refresh-design.md)

## Global Constraints

- Preserve existing theme, layout rhythm, colors (`#0B0B1A`, `#7C5CFF`, `#5B3DF5`, `#FF6B6B`, `#C6F24E`, `#F7F5FF`, `#E9E5FF`, `#E7E3FF`, `#5B5B72`, `#FFFFFF`), and fonts (`Sora` + `Plus Jakarta Sans`).
- Language is Bahasa Indonesia (`lang="id"`), creator & UMKM simplicity first, with AI integrations as centerpiece and team/dev power layered cleanly.
- Support 6 platforms accurately: YouTube, Instagram, Facebook, TikTok, Threads, Pinterest.
- Accurate free-tier limits: max 3 accounts/platform, unlimited monthly schedules, daily publish limits (YouTube 2, Instagram 5, Facebook 5, TikTok 3, Threads 5, Pinterest 5), carousel up to 10 items, Bulk CSV up to 20 rows.
- Explicitly mention AI clients/agents: Claude, ChatGPT, Cursor, Hermes, n8n, and other MCP/API-compatible agents.
- Add API Docs link (`import.meta.env.PUBLIC_API_DOCS_URL || "https://docs.postinger.id"`) in both `Navbar.astro` and `Footer.astro`.
- Use static install info for `@postinger/cli`, Chrome Extension, and Firefox Extension (no broken download links).
- Do not modify `apps/website/src/pages/blog/*` or legal pages.

## Review Focus

- Broken or missing `API Docs` link in desktop navbar, mobile navbar, or footer when `PUBLIC_API_DOCS_URL` is unset (must fall back to `https://docs.postinger.id`).
- Interactive 3-tab demo (`Kalender`, `Approval & Status`, `AI & MCP`) failing keyboard arrow navigation or leaving multiple panels visible.
- Static install cards for CLI / Chrome / Firefox accidentally rendering dead `<a href="#">` or 404 links instead of clean static status/commands.
- Inaccurate platform counts (still saying "4 platform" or "1 media") in `Announcement`, `Hero`, `Pricing`, `Faq`, `Comparison`, or `Layout` meta description.
- Overflow or cramped layout on mobile (`375px`) in the new `AiIntegrations.astro` and `Ecosystem.astro` sections or expanded `Navbar.astro`.

---

### Task 1: Centralize Updated Data & Copy in `site.ts`

**Files:**
- Modify: `apps/website/src/data/site.ts`

**Interfaces:**
- Produces exported constants consumed by Astro components: `plans`, `features`, `aiTools`, `aiClients`, `ecosystemApps`, `steps`, `faqs`, `testimonials`, `logos`, `navLinks`, `stats`, `heroWeek`, `weekDays`, `demoCalendar`, `demoQueue`, `demoAiSteps`, `comparison`, `formatIDR`.

- [ ] **Step 1: Update `apps/website/src/data/site.ts` with all 6-platform, AI, team approval, and ecosystem data**

Update `site.ts` to:
- Export `navLinks`: `[["Fitur", "#fitur"], ["AI & MCP", "#ai-integrasi"], ["Cara Kerja", "#cara-kerja"], ["Harga", "#harga"], ["FAQ", "#faq"]]`
- Export `logos`: `["YouTube", "Instagram", "Facebook", "TikTok", "Threads", "Pinterest", "AI Caption", "MCP OAuth 2.1", "WIB / WITA / WIT"]`
- Update `stats` to 4 items: `6` platform didukung, `3` akun per platform (Gratis), `0` batas bulanan jadwal (tanpa kuota), `13` tools MCP untuk AI agent.
- Update `plans` (`Gratis (MVP)` listing 6 platforms, carousel up to 10 items, AI caption & templates, draft & team approval, bulk CSV 20 rows, and accurate daily limits: YouTube 2, Instagram 5, Facebook 5, TikTok 3, Threads 5, Pinterest 5).
- Update `features` (6 cards covering: 6 Platform dalam Satu Alur, Carousel 10 Item & Import URL, Draft & Team Approval, Bulk CSV & Media Library, Analitik Performa, Koneksi OAuth Resmi & WIB/WITA/WIT).
- Add `aiClients` (`["Claude", "ChatGPT", "Cursor", "Hermes", "n8n", "AI Agent Lainnya"]`), `aiDashboardPoints`, `aiMcpCapabilities`, and `demoAiSteps` for the `AiIntegrations` and `Demo` sections.
- Add `ecosystemApps` for PWA + Web Share Target, Ekstensi Chrome (static info: segera rilis di Chrome Web Store), Ekstensi Firefox (static info: segera rilis di Firefox Add-ons), and Postinger CLI (`@postinger/cli` static info: paket CLI & binary segera dipublikasikan).
- Update `heroWeek`, `demoCalendar` (including Threads & Pinterest), `demoQueue` (including `Draft` and `Menunggu Approval`), `comparison` (including AI Indonesia, MCP & REST API, Team Approval, 6 Platform), `steps`, `testimonials`, and `faqs`.

- [ ] **Step 2: Run typecheck to verify `site.ts` compiles cleanly**

Run: `bun run typecheck -w @postinger/website`
Expected: 0 errors in `src/data/site.ts`.

---

### Task 2: Update Header, Footer, Announcement, and Layout Metadata

**Files:**
- Modify: `apps/website/src/components/Navbar.astro`
- Modify: `apps/website/src/components/Footer.astro`
- Modify: `apps/website/src/components/Announcement.astro`
- Modify: `apps/website/src/layouts/Layout.astro`

**Interfaces:**
- Consumes: `navLinks` from `../data/site`, `import.meta.env.PUBLIC_API_DOCS_URL || "https://docs.postinger.id"`.

- [ ] **Step 1: Add `API Docs` link to `Navbar.astro` (desktop nav and mobile menu)**
  - Define `const apiDocsUrl = import.meta.env.PUBLIC_API_DOCS_URL || "https://docs.postinger.id";`
  - Add `<a href={apiDocsUrl} target="_blank" rel="noopener noreferrer">API Docs</a>` in desktop nav and mobile menu alongside `navLinks`.
- [ ] **Step 2: Add `API Docs` link to `Footer.astro`**
  - Define `const apiDocsUrl = import.meta.env.PUBLIC_API_DOCS_URL || "https://docs.postinger.id";`
  - Add `["API Docs", apiDocsUrl]` to the `Produk` column (or `Developer` links) and update footer tagline to mention 6 platforms & AI.
- [ ] **Step 3: Update `Announcement.astro` and `Layout.astro`**
  - `Announcement.astro`: Update copy to mention **6 platform** (YouTube, Instagram, Facebook, TikTok, Threads, Pinterest) + **AI & MCP**.
  - `Layout.astro`: Update default `description` to mention 6 platforms, AI Caption, MCP OAuth 2.1, and team approval.
- [ ] **Step 4: Run typecheck**

Run: `bun run typecheck -w @postinger/website`
Expected: 0 errors.

---

### Task 3: Update Hero & Marquee, and Create `AiIntegrations.astro`

**Files:**
- Modify: `apps/website/src/components/Hero.astro`
- Modify: `apps/website/src/components/Marquee.astro`
- Create: `apps/website/src/components/AiIntegrations.astro`

**Interfaces:**
- Consumes: `heroWeek`, `weekDays`, `logos`, `aiClients`, `aiDashboardPoints`, `aiMcpCapabilities` from `../data/site`; `apiDocsUrl` (`PUBLIC_API_DOCS_URL || "https://docs.postinger.id"`).

- [ ] **Step 1: Update `Hero.astro` and `Marquee.astro`**
  - Keep existing Hero grid, colors, typography, and preview card structure; update copy to creator/UMKM-first **6 platforms + AI**, and update preview card pills/copy to show AI caption + 6 platforms (`IG`, `TikTok`, `FB`, `YT`, `Threads`, `Pin`).
  - Update `Marquee.astro` label from `"Dipercaya tim dari"` to `"Didukung penuh untuk"` so the platform & AI/timezone marquee reads naturally.
- [ ] **Step 2: Create `apps/website/src/components/AiIntegrations.astro`**
  - Section `id="ai-integrasi"` using the existing `#0B0B1A` dark-surface + `dark-grid` + `#7C5CFF` / `#C6F24E` visual language.
  - Header badge: `AI INTEGRATIONS`, headline emphasizing AI inside dashboard + connecting external AI clients/agents.
  - Two balanced cards:
    - **Card 1 — AI di Dalam Dashboard:** Caption & template generator (Bahasa Indonesia & Inggris, 4 gaya bahasa: santai, profesional, promosi, informatif, hashtag otomatis).
    - **Card 2 — Hubungkan AI Favoritmu (MCP + OAuth 2.1 & REST API):** Badges for **Claude, ChatGPT, Cursor, Hermes, n8n, & AI Agent Lainnya**, concise list of what AI can do (cek kalender, lihat analitik, import media URL, buat draft, ajukan approval, jadwalkan ke 6 platform), plus CTA button linking to `apiDocsUrl`.
- [ ] **Step 3: Run typecheck**

Run: `bun run typecheck -w @postinger/website`
Expected: 0 errors.

---

### Task 4: Update `Features.astro` & Create `Ecosystem.astro` (Static Install Info for CLI, Chrome, Firefox, PWA)

**Files:**
- Modify: `apps/website/src/components/Features.astro`
- Create: `apps/website/src/components/Ecosystem.astro`

**Interfaces:**
- Consumes: `features`, `ecosystemApps` from `../data/site`; `apiDocsUrl`.

- [ ] **Step 1: Update `Features.astro` heading & subcopy**
  - Update subcopy to reflect 6 platforms, carousel, AI, team approval, bulk CSV, and analytics while keeping the exact 3-column card grid styling.
- [ ] **Step 2: Create `apps/website/src/components/Ecosystem.astro`**
  - Section `id="ekosistem"` on `#F7F5FF` or white surface using existing `.card-hover` `rounded-[24px] border border-[#E7E3FF]` cards.
  - Render 4 cards from `ecosystemApps`:
    - **PWA & Web Share Target** (installable di HP/desktop, share langsung ke composer)
    - **Ekstensi Chrome** (static status badge `Segera di Chrome Web Store`, static install note, no broken link)
    - **Ekstensi Firefox** (static status badge `Segera di Firefox Add-ons`, static install note, no broken link)
    - **Postinger CLI (`@postinger/cli`)** (static status badge `Segera Rilis Publik`, static command/capability summary + link to `API Docs`)
- [ ] **Step 3: Run typecheck**

Run: `bun run typecheck -w @postinger/website`
Expected: 0 errors.

---

### Task 5: Update `Demo.astro`, `HowItWorks.astro`, `Comparison.astro`, `Pricing.astro`, `Faq.astro`, `FinalCta.astro`, and Wire `index.astro`

**Files:**
- Modify: `apps/website/src/components/Demo.astro`
- Modify: `apps/website/src/components/Comparison.astro`
- Modify: `apps/website/src/components/Pricing.astro`
- Modify: `apps/website/src/components/FinalCta.astro`
- Modify: `apps/website/src/pages/index.astro`

**Interfaces:**
- Consumes: `demoCalendar`, `demoQueue`, `demoAiSteps`, `comparison`, `plans`, `AiIntegrations`, `Ecosystem`.

- [ ] **Step 1: Expand `Demo.astro` to 3 tabs (`Kalender`, `Approval & Status`, `AI & MCP`)**
  - Add 3rd tab button `data-tab="ai-mcp"` and `#panel-ai-mcp` (`data-panel="ai-mcp" hidden`) showing a realistic prompt → MCP OAuth 2.1 action → draft/scheduled result.
  - Update `Status` tab badge styling to handle `Draft` and `Menunggu Approval` cleanly alongside `Terjadwal`, `Diproses`, `Terbit`, `Gagal`.
- [ ] **Step 2: Update `Comparison.astro`, `Pricing.astro`, and `FinalCta.astro` copy**
  - Update `Pricing.astro` badge/copy to keep Gratis MVP honest while noting 6 platforms, AI, and team approval.
  - Update `FinalCta.astro` copy to mention 6 platforms & AI.
- [ ] **Step 3: Wire `AiIntegrations` and `Ecosystem` into `apps/website/src/pages/index.astro`**
  - Order: `Hero` -> `Marquee` -> `AiIntegrations` -> `Features` -> `Ecosystem` -> `Demo` -> `HowItWorks` -> `Comparison` -> `Pricing` -> `Testimonials` -> `Faq` -> `FinalCta`.
- [ ] **Step 4: Run full verification for `@postinger/website`**

Run: `bun run typecheck -w @postinger/website && bun run build -w @postinger/website`
Expected: `astro check` passes with 0 errors and `astro build` completes cleanly.

---

### Task 6: Runtime Smoke Check & Final Verification

**Files:**
- Verify: built output & live preview of `apps/website`

- [ ] **Step 1: Run root typecheck and website build**

Run: `bun run typecheck && bun run build -w @postinger/website`
Expected: Exit code 0.

- [ ] **Step 2: Smoke-check rendered HTML in `apps/website/dist/index.html`**
  - Verify `docs.postinger.id` appears in header and footer.
  - Verify `Claude`, `ChatGPT`, `Cursor`, `Hermes`, `n8n`, `Threads`, `Pinterest`, `@postinger/cli`, `Chrome`, `Firefox` appear in rendered output.
  - Verify no broken `href="#"` links in `Ecosystem` or `Navbar`.
