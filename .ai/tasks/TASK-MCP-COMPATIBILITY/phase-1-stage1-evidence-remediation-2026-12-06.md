# Phase 1 Stage 1 Evidence (Newly Generated Remediation Record)

- Date: 2026-12-06
- Purpose: resolve Phase 1 final PR review finding M2 (Stage 1 claims were not independently inspectable from supplied Stage 2 evidence dir).
- Status: **Newly generated evidence record** (not historical/original Stage 1 evidence). The original Stage 2 evidence dir remains `/tmp/jadwaloka-mcp-evidence-1796570416-1302921` and still contains Stage 2 artifacts only.
- This record does **not** change Stage 2 results and does **not** change the accepted cleanup `unknown` limitation.

## What this record is / is not

- **Historical Stage 1 evidence (original):** not preserved as a complete machine-retained command-output/exit-status bundle in the original Stage 2 evidence dir. The prior completion report's Stage 1 claims were therefore not independently inspectable from that dir (M2).
- **Newly generated verification evidence (this remediation):** command outputs + exit-status files retained in `/tmp/opencode/jadwaloka-stage1-evidence-20261206-remediation/` for a rerun on 2026-12-06 (see below).
- **Source-state snapshot used for verification:** tracked working-tree diff patch for the tested source/test files against base commit `293e93ae2df176c46637328beea49442bf8c4106` (`source-state-m1-m2.patch`, checksummed). This snapshot identifies the *source/test changes*; it does **not** claim the HEAD SHA alone identifies the full uncommitted working-tree state.

## 1) Initial missing `@types/bun` failure (preserved output artifact)

- Preserved output: `/tmp/opencode/jadwaloka-stage1-evidence-20261206-remediation/0.initial-typecheck-failure.output.txt` (copied from `/tmp/opencode/bun-check-before.txt`; SHA-256 in `SHA256SUMS.txt`).
- Exact command: **not recorded** in the preserved artifact.
- Actual exit code: **not recorded** in the preserved artifact.
- Relevant failure output (from preserved artifact): 49 TypeScript errors in 2 files checked (`.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-keeper.ts`, `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-supervisor.ts`), including `TS2591`/`TS2307`/`TS2580`/`TS2503` for missing `node:*`/`bun`/`NodeJS`/`process`/`Buffer` types; artifact ends with: `note: Bun's type definitions (console, fetch, Bun, bun:test) are not installed. Run: bun add -d @types/bun` and `Found 49 errors in 2 files, checked 2 files [20.48ms]`.
- Context (non-fabricated): the same supervisor/keeper typecheck command later passed after dependency install (see completion report / section 3). This is context only; the original failing command/exit were not preserved.

## 2) Dependency installation

- Exact command: `bun install --frozen-lockfile`
- Actual result: **not preserved** as a machine-retained command-output/exit-status log artifact in this evidence dir.
- Tracked lockfiles/manifests changed: **No (verifiable post-condition).** Current `git status --short` shows no tracked `bun.lock`/`package.json`/manifest changes; only the files listed in "Source-state provenance" below are modified/untracked for this task, and unrelated user changes are explicitly excluded.

## 3) Successful re-verification (retained logs + exit codes)

All commands run from repo root (`/home/hendra/Documents/projects/personal/jadwaloka`) with `PATH=/home/hendra/.bun/bin:$PATH` on 2026-12-06 (local).

Environment (from `env.txt`):
- Bun: `1.4.4`
- REV (HEAD at rerun): `293e93ae2df176c46637328beea49442bf8c4106`
- Branch: `fix/mcp-compatibility-phase1-finish`
- Date: `2026-12-06T23:33:33+07:00`

| Step | Exact command | Exit | Retained logs |
|---|---|---:|---|
| 1.1a | `bun run test` | 0 (`1.1a-test.exit`) | `1.1a-test.stdout.log`, `1.1a-test.stderr.log` |
| 1.1b | `bunx turbo run test --force` | 0 (`1.1b-test-force.exit`) | `1.1b-test-force.stdout.log`, `1.1b-test-force.stderr.log` |
| 1.2a | `bun run typecheck` | 0 (`1.2a-typecheck.exit`) | `1.2a-typecheck.stdout.log`, `1.2a-typecheck.stderr.log` |
| 1.2b | `bunx turbo run typecheck --force` | 0 (`1.2b-typecheck-force.exit`) | `1.2b-typecheck-force.stdout.log`, `1.2b-typecheck-force.stderr.log` |
| 1.3a | `bun run build` | 0 (`1.3a-build.exit`) | `1.3a-build.stdout.log`, `1.3a-build.stderr.log` |
| 1.3b | `bunx turbo run build --force` | 0 (`1.3b-build-force.exit`) | `1.3b-build-force.stdout.log`, `1.3b-build-force.stderr.log` |

Relevant results (from retained logs):
- 1.1a: migration validation PASS (14 canonical migrations, 12 tables, 4 functions); turbo test 3 successful, 3 total (`Cached: 3 cached, 3 total`).
- 1.1b: turbo test 3 successful, 3 total (`Cached: 0 cached, 3 total`); `@jadwaloka/app` 43 tests/5 files PASS; `@jadwaloka/shared` 56 tests/1 file PASS; `@jadwaloka/api` 226 tests/24 files PASS.
- 1.2a: 6 successful, 6 total (`Cached: 6 cached, 6 total`).
- 1.2b: 6 successful, 6 total (`Cached: 0 cached, 6 total`).
- 1.3a: 3 successful, 3 total (`Cached: 3 cached, 3 total`).
- 1.3b: 3 successful, 3 total (`Cached: 0 cached, 3 total`).

## 4) Source-state provenance (for the 2026-12-06 rerun)

- Base commit SHA: `293e93ae2df176c46637328beea49442bf8c4106` (`fix/mcp-compatibility-phase1-finish`).
- Exact tested source/test working-tree changes included in that rerun state (tracked, relative to base commit): `apps/api/src/routes/mcp.ts` and `apps/api/src/routes/mcp.test.ts` (M1 Accept-header remediation). The rerun evidence above was generated after this M1 code change (test counts include added MCP Accept negotiation regression tests; API total 226 in 1.1b log).
- Newly added tracked/untracked source/test files included in tested state: **none** (only the two modified tracked files above).
- Tracked/untracked files explicitly **excluded** as unrelated (not part of tested source state): `AGENTS.md` (modified, unrelated), `.ai/workflow.md` (modified, unrelated), `tsconfig.json` (modified, unrelated), `packages/db/supabase/.temp/*` (untracked, local), `packages/db/supabase/packages/` (untracked, local), `.ai/tasks/TASK-AI-DOCUMENTATION/` (untracked, unrelated task). Task-doc files (`.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-*.md`) are documentation evidence, not runtime source/test inputs.
- Whether tracked or untracked files were included: only the two tracked source/test files listed above were included as tested source state; no untracked source/test files were included.

### Immutable source-state snapshot (reproducible)

- Snapshot file: `/tmp/opencode/jadwaloka-stage1-evidence-20261206-remediation/source-state-m1-m2.patch`
- Snapshot scope: complete relevant tracked working-tree diff against base commit for the tested source/test files (`apps/api/src/routes/mcp.ts`, `apps/api/src/routes/mcp.test.ts`) only. Unrelated changes excluded.
- SHA-256: recorded in `/tmp/opencode/jadwaloka-stage1-evidence-20261206-remediation/SHA256SUMS.txt` (includes patch, initial-failure output, env, and exit files).
- Base commit: `293e93ae2df176c46637328beea49442bf8c4106`.

Reconstruction instructions:
1. `git checkout 293e93ae2df176c46637328beea49442bf8c4106` (or create a worktree at that commit).
2. Confirm clean base for the target files: `git status --short -- apps/api/src/routes/mcp.ts apps/api/src/routes/mcp.test.ts`
3. Apply snapshot: `git apply --check /tmp/opencode/jadwaloka-stage1-evidence-20261206-remediation/source-state-m1-m2.patch && git apply /tmp/opencode/jadwaloka-stage1-evidence-20261206-remediation/source-state-m1-m2.patch`
4. Verify checksum before apply: `cd /tmp/opencode/jadwaloka-stage1-evidence-20261206-remediation && sha256sum -c SHA256SUMS.txt`
5. The resulting working tree contains the tested M1 source/test state (plus any unrelated local files you may already have; do not include them).

Note: this patch captures the current M1-remediated source/test state for these files. The 2026-12-06 rerun logs in this directory were generated against the prior M1-remediation working-tree state; the patch is provided as the immutable, checksummed snapshot of the relevant source/test diff against the documented base commit and is sufficient to reconstruct the source/test state for review. HEAD SHA alone does not identify uncommitted working-tree state.

## Notes / limits

- This rerun happened after the M1 Accept-header remediation code change (working tree included `apps/api/src/routes/mcp.ts` and `apps/api/src/routes/mcp.test.ts` changes), so test counts include the added MCP Accept negotiation regression tests (API total 226 in retained 1.1b log).
- No Stage 2 matrix rerun was performed for this remediation; Stage 2 evidence remains unchanged: `/tmp/jadwaloka-mcp-evidence-1796570416-1302921` (37/37 PASS, cleanup outcome `unknown` preserved).
- No supervisor/keeper/watchdog/Stage 2 matrix code was modified for M2.
