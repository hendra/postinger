# Blog Expansion — SEO, AEO & GEO Articles for New Postinger Features

**Date:** 2026-12-07  
**Target Workspace:** `apps/website`  
**Status:** Draft (awaiting user approval)

---

## 1. Intent & Why

Postinger’s blog currently reflects the 4-platform MVP era (for example, `ai-caption-bahasa-indonesia.astro` still says AI Caption is unavailable, and `blog/index.astro` still promotes 4-platform MVP). Meanwhile, Postinger now ships AI Caption & Templates, MCP OAuth 2.1 + REST API (`Claude`, `ChatGPT`, `Cursor`, `Hermes`, `n8n`), Threads, Pinterest, Carousels (10 items), Bulk CSV (20 rows), and Drafts & Team Approval.

Creating dedicated, high-keyword **SEO, AEO (Answer Engine Optimization), and GEO (Generative Engine Optimization)** articles captures search and AI-answer traffic across these new capabilities while keeping every claim 100% factual to the product.

---

## 2. Approaches Considered

| Approach | Summary | Trade-offs |
|---|---|---|
| **A. 6 Focused SEO/AEO/GEO Articles + AI Caption & Index Refresh (Selected)** | Publish 6 targeted articles (one primary keyword cluster each) using `BlogArticle.astro` with `Article`, `BreadcrumbList`, `FAQPage`, and `HowTo` JSON-LD, plus update `ai-caption-bahasa-indonesia.astro` and `blog/index.astro` to reflect live AI & 6-platform features. | Strongest keyword/entity focus for Google & AI answer engines (ChatGPT, Perplexity, Gemini); zero template/theme disruption. |
| B. 2–3 Broad Mega-Guides | Combine MCP, REST API, Threads, Pinterest, and Approvals into 2 long posts. | Dilutes search intent, weakens AEO direct-answer matching, and lowers CTR for specific queries like `cara jadwalkan threads`. |

---

## 3. Article Lineup (6 New + 1 Refresh)

1. **`cara-hubungkan-claude-chatgpt-cursor-mcp-sosmed`** (Kategori: `AI & MCP`)
   - *Primary Keywords:* `MCP social media`, `hubungkan Claude ke Instagram TikTok`, `otomasi konten AI agent`, `Postinger MCP OAuth 2.1`
   - *Focus:* How creators, teams, and power users connect Claude, ChatGPT, Cursor, Hermes, and other MCP clients via OAuth 2.1 to read calendars, check analytics, generate captions, create drafts, submit for approval, and schedule across 6 platforms.
2. **`otomasi-sosmed-n8n-hermes-rest-api`** (Kategori: `Otomasi`)
   - *Primary Keywords:* `n8n auto post social media`, `API jadwal posting media sosial`, `automasi konten AI REST API`
   - *Focus:* Practical workflow automation using n8n, Hermes, and Postinger Workspace REST API (`/v1/api/*`, idempotency keys, `docs.postinger.id`) for agencies and developers.
3. **`cara-jadwalkan-postingan-threads`** (Kategori: `Threads`)
   - *Primary Keywords:* `cara jadwalkan postingan threads`, `auto post threads instagram`, `aplikasi scheduler threads indonesia`
   - *Focus:* Scheduling Threads posts (text, image, video) alongside Instagram/TikTok/X-style micro-content, daily limits (5/akun/hari), and WIB/WITA/WIT timing.
4. **`cara-jadwalkan-pin-pinterest-otomatis`** (Kategori: `Pinterest`)
   - *Primary Keywords:* `cara jadwalkan pinterest`, `auto post pinterest indonesia`, `strategi pinterest toko online`
   - *Focus:* Scheduling Pinterest Pins & Carousels with board selection and destination `https://` links for UMKM, blogs, and e-commerce traffic.
5. **`workflow-draft-approval-konten-tim-agensi`** (Kategori: `Tim & Agensi`)
   - *Primary Keywords:* `workflow approval konten media sosial`, `aplikasi approval konten tim`, `cara review konten sosmed agensi`
   - *Focus:* End-to-end `Draft → Pending Approval → Scheduled → Published` workflow across Web App, PWA, Extensions, CLI, and MCP.
6. **`cara-jadwalkan-carousel-instagram-bulk-csv`** (Kategori: `Workflow`)
   - *Primary Keywords:* `cara jadwalkan carousel instagram`, `bulk upload jadwal posting csv`, `cara import media url sosmed`
   - *Focus:* Uploading up to 10-item Carousels (Instagram & Pinterest), importing media via URL, and batching up to 20 posts via CSV (including draft/approval rows).
7. **Refresh `ai-caption-bahasa-indonesia.astro` & `blog/index.astro`**
   - Update `ai-caption-bahasa-indonesia.astro` (`dateModified: '2026-12-07'`) so it accurately states that **AI Caption & Template Generator** (ID/EN, 4 tones, 3 output sizes) is **now live** in Postinger, alongside MCP integration.
   - Update `blog/index.astro` description & CTA copy to reflect 6 platforms and AI.

---

## 4. SEO, AEO & GEO Content Standards

- **AEO / GEO Direct-Answer Structure:** Every article starts with a concise, factual `tldr` (`Ringkasan Cepat`) that directly answers the core question in plain Indonesian, followed by question-oriented `H2` headings, structured `<table>` comparisons, bullet checklists, and `FAQPage` + `HowTo` JSON-LD schemas.
- **UI/UX & Theme Preservation:** Reuse `BlogArticle.astro` and existing `.blog-table`, `.blog-ul`, `.blog-callout`, `.blog-faq` styles without changing global theme, colors, or fonts.
- **Factual Accuracy:** All platform counts (6), daily publish limits (`YT 2, IG 5, FB 5, TT 3, Threads 5, Pinterest 5`), carousel limit (`10`), bulk CSV limit (`20`), and static status of CLI/Chrome/Firefox extensions match `packages/shared` and the main landing page.

---

## 5. Verification Plan

1. Run `bun run --filter @postinger/website typecheck` (`astro check`).
2. Run `bun run --filter @postinger/website build` and verify all new `/blog/<slug>/index.html`, `/blog/index.html`, `/sitemap.xml`, and `/blog/rss.xml` outputs build cleanly.
