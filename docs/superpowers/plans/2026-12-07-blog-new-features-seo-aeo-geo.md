# Blog Expansion — SEO, AEO & GEO Articles Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (or subagent-driven-development) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Publish 6 new SEO/AEO/GEO blog articles covering Postinger’s new features (MCP AI integrations, n8n/Hermes/REST API, Threads, Pinterest, Team Approval, and Carousel/Bulk CSV), and refresh `ai-caption-bahasa-indonesia.astro` and `blog/index.astro` to reflect live AI & 6-platform features.

**Architecture:** Add 6 `BlogPost` metadata entries to `apps/website/src/data/blog.ts` and create 6 `.astro` pages in `apps/website/src/pages/blog/` using the existing `BlogArticle.astro` layout (`tldr`, `toc`, `faqs`, `howTo`, structured `.blog-table` / `.blog-ul` / `.blog-callout`). Update `ai-caption-bahasa-indonesia.astro` and `blog/index.astro` in place.

**Tech Stack:** Astro 5 (`@postinger/website`), `BlogArticle.astro`, JSON-LD (`Article`, `BreadcrumbList`, `FAQPage`, `HowTo`), TypeScript (`astro check`).

**Spec:** [2026-12-07-blog-new-features-seo-aeo-geo-design.md](../../specs/2026-12-07-blog-new-features-seo-aeo-geo-design.md)

## Global Constraints

- Preserve existing `BlogArticle.astro` theme, colors, fonts, and CSS classes (`.blog-h2`, `.blog-h3`, `.blog-ul`, `.blog-table`, `.blog-callout`).
- Keep all product claims 100% factual: 6 platforms (YouTube, Instagram, Facebook, TikTok, Threads, Pinterest), daily limits (`YT 2, IG 5, FB 5, TT 3, Threads 5, Pinterest 5`), Carousel max 10 items, Bulk CSV max 20 rows, AI Caption & Templates (ID/EN, 4 tones, 3 sizes), MCP OAuth 2.1 (13+ tools, Claude/ChatGPT/Cursor/Hermes/n8n), Workspace REST API (`/v1/api/*`, `https://docs.postinger.id`), and static status for unpublished CLI/Chrome/Firefox store links.
- Every new article includes SEO/AEO/GEO elements: direct-answer `tldr`, `toc`, `howTo` steps, `faqs` (4–5 Q&As), at least one structured comparison/reference table, and internal links to `/` and `https://docs.postinger.id` where relevant.

## Review Focus

- `getBlogPost('<slug>')!` returning `undefined` if a `.astro` filename and `slug` in `blog.ts` do not match exactly.
- Broken HTML/Astro JSX syntax (e.g., unescaped `{` or `<` in code examples or JSON snippets inside `.astro` templates).
- Outdated MVP claims remaining in `ai-caption-bahasa-indonesia.astro` or `blog/index.astro`.
- Duplicate slugs or missing `keywords` / `description` in `blog.ts`.
- Sitemap (`/sitemap.xml`) and RSS (`/blog/rss.xml`) failing to build with new entries.

---

### Task 1: Add 6 New Entries & Update AI Caption Entry in `blog.ts`

**Files:**
- Modify: `apps/website/src/data/blog.ts`

**Interfaces:**
- Produces `blogPosts` entries for:
  1. `cara-hubungkan-claude-chatgpt-cursor-mcp-sosmed`
  2. `otomasi-sosmed-n8n-hermes-rest-api`
  3. `cara-jadwalkan-postingan-threads`
  4. `cara-jadwalkan-pin-pinterest-otomatis`
  5. `workflow-draft-approval-konten-tim-agensi`
  6. `cara-jadwalkan-carousel-instagram-bulk-csv`
- Updates `ai-caption-bahasa-indonesia` title/description/dateModified to reflect live AI Caption & Template features.

- [ ] **Step 1: Update `apps/website/src/data/blog.ts`**
- [ ] **Step 2: Run `bun run --filter @postinger/website typecheck`** (Expected: 0 errors)

---

### Task 2: Create AI & Automation Articles (`MCP` + `n8n & REST API`)

**Files:**
- Create: `apps/website/src/pages/blog/cara-hubungkan-claude-chatgpt-cursor-mcp-sosmed.astro`
- Create: `apps/website/src/pages/blog/otomasi-sosmed-n8n-hermes-rest-api.astro`

- [ ] **Step 1: Write `cara-hubungkan-claude-chatgpt-cursor-mcp-sosmed.astro`** (covers MCP OAuth 2.1, Claude, ChatGPT, Cursor, Hermes, 13+ tools, `HowTo` + `FAQPage` + comparison table + `docs.postinger.id` link).
- [ ] **Step 2: Write `otomasi-sosmed-n8n-hermes-rest-api.astro`** (covers n8n, Hermes, `/v1/api/*`, idempotency keys, cursor pagination, `HowTo` + `FAQPage` + endpoint table + `docs.postinger.id` link).
- [ ] **Step 3: Run `bun run --filter @postinger/website typecheck`** (Expected: 0 errors)

---

### Task 3: Create New Platform Articles (`Threads` + `Pinterest`)

**Files:**
- Create: `apps/website/src/pages/blog/cara-jadwalkan-postingan-threads.astro`
- Create: `apps/website/src/pages/blog/cara-jadwalkan-pin-pinterest-otomatis.astro`

- [ ] **Step 1: Write `cara-jadwalkan-postingan-threads.astro`** (covers Threads scheduling, text/image/video, 5/akun/hari limit, WIB/WITA/WIT, `HowTo` + `FAQPage` + table).
- [ ] **Step 2: Write `cara-jadwalkan-pin-pinterest-otomatis.astro`** (covers Pinterest Pins & Carousels, board selection, `https://` destination URL, 5/akun/hari limit, UMKM/blog traffic strategy, `HowTo` + `FAQPage` + table).
- [ ] **Step 3: Run `bun run --filter @postinger/website typecheck`** (Expected: 0 errors)

---

### Task 4: Create Team & Workflow Articles (`Draft & Approval` + `Carousel & Bulk CSV`)

**Files:**
- Create: `apps/website/src/pages/blog/workflow-draft-approval-konten-tim-agensi.astro`
- Create: `apps/website/src/pages/blog/cara-jadwalkan-carousel-instagram-bulk-csv.astro`

- [ ] **Step 1: Write `workflow-draft-approval-konten-tim-agensi.astro`** (covers `Draft → Pending Approval → Scheduled → Published`, workspace roles, Web/PWA/Extensions/CLI/MCP consistency, `HowTo` + `FAQPage` + table).
- [ ] **Step 2: Write `cara-jadwalkan-carousel-instagram-bulk-csv.astro`** (covers IG & Pinterest Carousels up to 10 items, URL media import, Bulk CSV up to 20 rows including draft/approval rows, `HowTo` + `FAQPage` + table).
- [ ] **Step 3: Run `bun run --filter @postinger/website typecheck`** (Expected: 0 errors)

---

### Task 5: Refresh `ai-caption-bahasa-indonesia.astro` & `blog/index.astro` and Verify Build

**Files:**
- Modify: `apps/website/src/pages/blog/ai-caption-bahasa-indonesia.astro`
- Modify: `apps/website/src/pages/blog/index.astro`

- [ ] **Step 1: Update `ai-caption-bahasa-indonesia.astro`** so it accurately explains that AI Caption & Template Generator (ID/EN, 4 tones, 3 lengths) and MCP integration are now live in Postinger.
- [ ] **Step 2: Update `blog/index.astro`** description and bottom CTA to reflect 6 platforms + AI + MCP.
- [ ] **Step 3: Run full verification**

Run: `bun run --filter @postinger/website typecheck && bun run --filter @postinger/website build`
Expected: `0 errors`, `40 page(s) built` cleanly, and all 6 new `/blog/<slug>/index.html` files + `/sitemap.xml` + `/blog/rss.xml` exist.
