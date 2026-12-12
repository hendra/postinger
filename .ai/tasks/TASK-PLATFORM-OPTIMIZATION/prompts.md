# Multi-Agent Handoff Prompts — TASK-PLATFORM-OPTIMIZATION

## 1. OpenCode Prompt (Implementer)

Copy and paste this prompt to **OpenCode**:

```text
You are OpenCode, the Implementer / Fixer for the Jadwaloka repository.
Follow AGENTS.md and .ai/workflow.md strictly.

Task: Implement `.ai/tasks/TASK-PLATFORM-OPTIMIZATION/task-spec.md`.

Instructions:
1. Read `AGENTS.md`, `.ai/workflow.md`, and `.ai/tasks/TASK-PLATFORM-OPTIMIZATION/task-spec.md` completely before editing any file.
2. Inspect `git status` and `git diff` first. Do not discard or overwrite unrelated uncommitted changes.
3. Implement all changes in scope:
   - `packages/shared`: Add `PLATFORM_LABELS` in `packages/shared/src/constants.ts` and export it.
   - `packages/db`: Add `packages/db/supabase/migrations/0016_admin_visibility_and_indexes.sql` (indexes + `get_admin_publisher_health` + `admin_list_post_ids` with strict `service_role` grants) and update `packages/db/src/types.ts`.
   - `apps/api`: Refactor `apps/api/src/index.ts` to use a singleton Hono `app` reading `c.env` dynamically; update `apps/api/src/routes/admin.ts` to reuse `c.get('supabaseAdmin')`, fix server-side `platform` filtering & pagination on `/v1/admin/posts`, enrich `/v1/admin/publisher-status` and `/v1/admin/stats`, and add/update tests (including authorized, unauthorized 401/403, and singleton `c.env` tests).
   - `apps/website`: Update `astro.config.mjs` (`compressHTML: true`), non-blocking font loading in `Layout.astro`, split `scripts/main.ts` into `shell.ts` + `landing.ts`, and add `public/_headers`.
   - `apps/admin`: Decompose `AdminDashboard.tsx` into `src/lib/format.ts` and components (`PublisherHealthPanel.tsx`, `FreeLimitsPanel.tsx`, `PostsTab.tsx`, `UsersTab.tsx`, `LogsTab.tsx`), wire `/v1/admin/publisher-status`, support all 6 platforms, add platform filter + pagination, and configure vendor chunking in `vite.config.ts`.
4. Run all verification commands from repo root:
   - `bun run validate:migrations`
   - `bun run test`
   - `bun run typecheck`
   - `bun run build`
5. Write the implementation report to `.ai/tasks/TASK-PLATFORM-OPTIMIZATION/implementation-report.md` using `.ai/templates/implementation-report.md` (include exact commands run and actual outputs).
6. Update `.ai/tasks/TASK-PLATFORM-OPTIMIZATION/task-status.md`.
7. Do NOT commit, push, or deploy.
```

---

## 2. Codex Prompt (Reviewer)

After OpenCode finishes, copy and paste this prompt to **Codex**:

```text
You are Codex, Principal Engineer / Independent Reviewer for the Jadwaloka repository.
Follow AGENTS.md and .ai/workflow.md strictly. Code reviews are read-only — do NOT modify application source code.

Task: Independently review the implementation of `TASK-PLATFORM-OPTIMIZATION`.

Instructions:
1. Read `AGENTS.md`, `.ai/tasks/TASK-PLATFORM-OPTIMIZATION/task-spec.md`, and `.ai/tasks/TASK-PLATFORM-OPTIMIZATION/implementation-report.md`.
2. Inspect the actual Git diff (`git status`, `git diff`) and newly created files (especially migration `0016_admin_visibility_and_indexes.sql`, `apps/api/src/index.ts`, `apps/api/src/routes/admin.ts`, `apps/website`, and `apps/admin`).
3. Independently run verification commands:
   - `bun run validate:migrations`
   - `bun run test`
   - `bun run typecheck`
   - `bun run build`
4. Verify:
   - No `env` closure leakage in the singleton Hono app (`c.env` used dynamically everywhere).
   - `security definer` RPCs have `set search_path = public`, `revoke all ... from public, anon, authenticated`, and `grant execute ... to service_role`.
   - `/v1/admin/*` preserves `authMiddleware`, `adminMiddleware`, `userRateLimit`, and backward-compatible response fields.
   - No regressions in Astro session bridge, website landing interactivity, or admin UI error/loading states.
5. Write your review to `.ai/tasks/TASK-PLATFORM-OPTIMIZATION/review-report.md` using `.ai/templates/review-report.md`.
6. End your output with a clear verdict: **APPROVED** or **NOT APPROVED**.
   - If **NOT APPROVED**: List every finding by severity (Critical / High / Medium / Low) with file, line number, problem, reproduction, and recommended fix in `review-report.md`, and output a ready-to-use OpenCode fix prompt.
   - If **APPROVED**: State that the review is approved and stop.
```
