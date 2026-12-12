# Design Doc: AI Template Generator in `/settings` Template Caption

**Date:** 2026-12-07
**Status:** Draft (awaiting approval)
**Scope:** Small feature (`apps/api` + `apps/app`)

## 1. Intent & Why
Users creating reusable caption templates in `/settings` (`Template Caption`) currently have to write **Judul template**, **Caption**, and **Hashtag** from scratch. Integrating the AI generator lets them start from a rough idea and generate a complete, ready-to-tweak template (`title`, `caption`, `hashtags`) in one go.

## 2. Goals, Non-Goals, Anti-Goals
- **Goals:**
  - Generate `title` (≤ 120 chars), `caption` (≤ `CAPTION_MAX_LENGTH`), and `hashtags` (space-separated `#tag` string, ≤ 500 chars) from a single rough idea + tone/language/size controls.
  - Keep the workflow non-destructive: show a live preview of the generated template and let the user apply it to the form (`Pakai ke form` / `Ganti isi form`) before saving.
  - Match Jadwaloka's existing design system (`Inter`, `--primary: #6D5EFc`, `--primary-soft: #F2F0FF`, `--line: #E7E7EF`) with clean visual hierarchy, accessible keyboard focus, and responsive layout down to mobile.
- **Non-Goals:**
  - Per-field independent AI regenerate buttons (user chose one-go full template generation).
  - Auto-saving generated templates directly to the database without user review.
  - Modifying `/v1/ai/caption` behavior for `Composer.tsx`.
- **Anti-Goals:**
  - Silently overwriting unsaved manual edits or an active edit session when generating.
  - Exposing API keys, workspace secrets, or user PII to the LLM provider.

## 3. Approaches Considered
1. **Embedded AI Studio inside the Template Form (Chosen):** A collapsible AI generator surface directly above `Judul template`, `Caption`, and `Hashtag` in the left column of `Template Caption`. Keeps prompt iteration, editable fields, and saved templates side-by-side with zero context switching.
2. **Modal / Drawer:** Keeps the default card compact, but hides the form behind an overlay when iterating on prompts.
3. **Manual / AI Mode Toggle:** Forces a tab switch every time the user wants to adjust the idea and regenerate.

## 4. Technical & UI/UX Design

### Backend (`apps/api`)
- **Shared Groq helper (`apps/api/src/lib/ai-caption.ts`):**
  - Extract common Groq fetch/error-handling logic from `generateCaptionWithGroq` so both caption and template generation share timeout, rate-limit (429), auth (401/403 -> 502), and JSON parsing guards without duplicating code.
  - Add `generateTemplateWithGroq(env, input)`:
    - System prompt instructs the model to return strict JSON `{"title":"...","caption":"...","hashtags":["#tag1","#tag2"]}` tailored for **reusable social media templates** (concise `title` ≤ 120 chars, reusable `caption` with optional `[placeholder]` markers where helpful, up to 8 relevant `hashtags`).
    - Normalizes `title` (trimmed, clamped to 120 chars), `caption` (trimmed, clamped to `CAPTION_MAX_LENGTH`), and `hashtags` (deduplicated `#tag` list, joined/clamped safely).
- **Route (`apps/api/src/routes/ai.ts`):**
  - Add `POST /v1/ai/template` with `authMiddleware`, `workspaceMiddleware`, and `userRateLimit('ai:template', 10, 60_000)`.
  - Validates `{ topic (3..500), language ('id'|'en'), tone ('santai'|'profesional'|'promosi'|'informatif'), outputSize ('short'|'medium'|'long') }`.
  - Returns `{ title, caption, hashtags, meta: { provider: 'groq-compatible', model, draft: true } }`.

### Frontend (`apps/app/src/pages/Settings.tsx` & `apps/app/src/styles.css`)
- **Design Plan (grounded in existing tokens):**
  - **Palette:** `#FFFFFF` card surface, `#FAFAFF` / `#F2F0FF` subtle tinted AI studio container, `#E7E3FF` hairline border, `#6D5EFc` primary action, `#1F1F2A` text, `#6B6B80` muted copy.
  - **Typography:** `Inter`, clear sentence-case labels, no all-caps eyebrows, no decorative badges.
  - **Layout & Flow:**
    ```text
    +----------------------------------+----------------------------------+
    | [AI Template Studio (collapsible)]| Template tersimpan               |
    |  Ide / topik + Nada + Panjang    |  - Promo Kopi Pagi               |
    |  [Generate template]             |  - Tips Bisnis Mingguan          |
    |  (Preview: Judul, Caption, #tags)|                                  |
    |  [Terapkan ke form]              |                                  |
    |----------------------------------|                                  |
    | Judul template                   |                                  |
    | Caption (0/2200)                 |                                  |
    | Hashtag (opsional)               |                                  |
    | [Tambah template]                |                                  |
    +----------------------------------+----------------------------------+
    ```
  - **Interaction details:**
    - Clicking `Generate template` calls `POST /v1/ai/template` and renders a structured preview showing **Judul**, **Caption**, and **Hashtag** clearly separated.
    - If `draft.title`, `draft.caption`, and `draft.hashtags` are all empty, the primary action says `Pakai ke form`; if any field already has text, it says `Ganti isi form` so the user knows it will replace current inputs.
    - Applying sets `draft` (`{ title, caption, hashtags: hashtags.join(' ') }`), clears the preview (or keeps a subtle "Diterapkan" status), and lets the user edit before clicking `Tambah template` / `Simpan perubahan`.

## 5. Verification Plan
- Unit/route tests in `apps/api/src/routes/ai.test.ts` covering `POST /v1/ai/template` (validation, 503 when unconfigured, structured `{ title, caption, hashtags }` response without secret leakage, timeout/429/malformed JSON handling).
- Run `bun run test -w @jadwaloka/api`, `bun run typecheck`, and `bun run build`.
