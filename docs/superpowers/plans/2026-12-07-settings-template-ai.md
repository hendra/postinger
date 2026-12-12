# Settings Template AI Generator Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Integrate one-go AI template generation (`title`, `caption`, `hashtags`) into the **Template Caption** section of `/settings`.

**Architecture:** Extract shared Groq request/error handling in `apps/api/src/lib/ai-caption.ts`, expose `POST /v1/ai/template` in `apps/api/src/routes/ai.ts`, and add an embedded collapsible AI Template Studio in `apps/app/src/pages/Settings.tsx` styled with Jadwaloka's existing design tokens in `apps/app/src/styles.css`.

**Tech Stack:** TypeScript, Hono, Zod, Preact, Bun test (`bun:test`), Vite.

**Spec:** `docs/superpowers/specs/2026-12-07-settings-template-ai-design.md`

## Global Constraints
- `title` max length: `TEMPLATE_TITLE_MAX_LENGTH` (120 chars).
- `caption` max length: `CAPTION_MAX_LENGTH` (2200 chars).
- `hashtags` max length when joined: `TEMPLATE_HASHTAGS_MAX_LENGTH` (500 chars), max 8 normalized `#tag` items.
- Existing `POST /v1/ai/caption` contract and tests must remain unchanged.
- Never expose `GROQ_API_KEY`, user IDs, or OAuth tokens to the LLM provider or frontend.
- Preserve existing Indonesian UI copy conventions and accessible focus/responsive behavior.

## Review Focus
- `topic` shorter than 3 chars or > 500 chars returns `400` validation error cleanly.
- Missing `GROQ_API_KEY` returns `503` with Indonesian not-configured message.
- Provider returning `title` > 120 chars or empty `title` is safely clamped or rejected with `502` instead of failing `/v1/templates` save later.
- Applying AI result when the user already has unsaved text in `Judul template`, `Caption`, or `Hashtag` clearly indicates replacement (`Ganti isi form`) rather than silently overwriting.
- Mobile layout (`<= 900px` and `<= 560px`) stacks controls cleanly without horizontal overflow.

---

### Task 1: Backend `POST /v1/ai/template` endpoint & shared Groq helper

**Files:**
- Modify: `apps/api/src/lib/ai-caption.ts`
- Modify: `apps/api/src/routes/ai.ts`
- Test: `apps/api/src/routes/ai.test.ts`

**Interfaces:**
- Produces: `generateTemplateWithGroq(env: CaptionGenerationEnv, input: TemplateInput): Promise<TemplateGenerationResult>` in `apps/api/src/lib/ai-caption.ts`
- Produces: `POST /v1/ai/template` returning `{ title: string, caption: string, hashtags: string[], meta: { provider: 'groq-compatible', model: string, draft: true } }`

- [ ] **Step 1: Write failing tests for `POST /v1/ai/template` in `apps/api/src/routes/ai.test.ts`**
  Add tests for: invalid input (`400`), missing `GROQ_API_KEY` (`503`), valid structured `{ title, caption, hashtags }` response with clamping & no secret leakage (`200`), timeout (`502`), rate limit (`429`), and malformed JSON (`502`).
- [ ] **Step 2: Run `bun test apps/api/src/routes/ai.test.ts` to verify new tests fail**
- [ ] **Step 3: Refactor `apps/api/src/lib/ai-caption.ts` to share Groq HTTP call/error handling and implement `generateTemplateWithGroq`**
- [ ] **Step 4: Add `POST /v1/ai/template` to `apps/api/src/routes/ai.ts`**
- [ ] **Step 5: Run `bun test apps/api/src/routes/ai.test.ts` and verify all tests pass**

---

### Task 2: Frontend AI Template Studio in `/settings`

**Files:**
- Modify: `apps/app/src/pages/Settings.tsx`
- Modify: `apps/app/src/styles.css`

**Interfaces:**
- Consumes: `POST /v1/ai/template` with `{ topic, language: 'id', tone, outputSize }`

- [ ] **Step 1: Add embedded collapsible AI Template Studio to `Template Caption` in `apps/app/src/pages/Settings.tsx`**
  - State: `aiOpen` (or `<details class="composer-disclosure composer-ai-card">`), `aiTopic`, `aiTone` (`santai` | `profesional` | `promosi` | `informatif`), `aiSize` (`short` | `medium` | `long`), `aiLoading`, `aiError`, `aiResult: { title: string; caption: string; hashtags: string[] } | null`, `aiApplied` feedback.
  - Validation: require `aiTopic.trim().length >= 3` before calling API.
  - Preview card displaying **Judul**, **Caption**, and **Hashtag** clearly.
  - Non-destructive apply button: `Pakai ke form` when form is empty, `Ganti isi form` when any draft field is non-empty.
- [ ] **Step 2: Add/refine CSS in `apps/app/src/styles.css` for `.settings-ai-preview-row`, `.settings-ai-controls`, and responsive stacking**
- [ ] **Step 3: Run `bun run typecheck` and `bun run build -w @jadwaloka/app` to verify compilation**

---

### Task 3: Full Verification

- [ ] **Step 1: Run `bun run test`**
- [ ] **Step 2: Run `bun run typecheck`**
- [ ] **Step 3: Run `bun run build`**
- [ ] **Step 4: Inspect `git diff` to ensure clean, focused changes**
