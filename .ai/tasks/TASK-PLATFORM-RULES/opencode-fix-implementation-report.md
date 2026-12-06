# OpenCode Fix Implementation Report — TASK-PLATFORM-RULES

## Scope

Applied only the three surgical fixes requested in `.ai/tasks/TASK-PLATFORM-RULES/opencode-fix-report.md`.

No commit, push, merge, deploy, dependency addition, or migration was performed.

## Changed files

- `apps/app/src/pages/Composer.tsx`
  - Added a `mediaPickGuard` ref (`createMediaPickGuard()`) and used a pick token for `onFileChange` metadata reads.
  - Metadata (or metadata-read failure) is applied only when the read still belongs to the current pick (`isCurrent(pickId)`).
  - Selecting an existing library asset now invalidates in-flight file metadata reads before clearing file/metadata state.
- `apps/app/src/lib/media-metadata.ts`
  - Added exported `createMediaPickGuard()` (small testable guard) used by Composer.
- `apps/app/src/lib/media-metadata.test.ts` (new)
  - Focused regression for out-of-order metadata resolution and invalidation.
- `apps/api/src/lib/tiktok-creator-info.ts` (new)
  - Added shared TikTok creator-info fetch/normalize/constraint validation helpers (reused by route + post-creation boundary).
- `apps/api/src/lib/post-creation.ts`
  - Enforces TikTok creator capabilities server-side during post creation (scheduling trust boundary).
  - For TikTok targets, requires encryption key/token, fetches creator info, fails closed on creator-info query failure, and rejects unavailable privacy level, creator-disabled interaction settings that would be enabled, and duration over creator max.
  - Uses existing localized messages (`TIKTOK_PRIVACY_REQUIRED`, `TIKTOK_VIDEO_DURATION_INVALID`, `INVALID_INPUT`, `OAUTH_FAILED`) and preserves static schema/media validation.
- `apps/api/src/routes/social-accounts.ts`
  - Reused `fetchTikTokCreatorInfo()` helper in the existing creator-info endpoint to avoid normalization drift.
- `apps/api/src/routes/posts.test.ts`
  - Added focused API regressions for unavailable privacy level, duration/disabled-setting violation, and creator-info query failure (fail-closed 502).
- `apps/api/src/routes/bulk.test.ts`
  - Updated TikTok bulk import success fixture to include encrypted token and mocked creator-info/decrypt path required by the new server-side trust-boundary check (no behavior loosening).
- `packages/shared/src/platform-rules.ts`
  - Updated `countHashtags()` boundary matching to count punctuation-separated hashtags (`#one,#two`) while keeping Unicode letter/number/underscore token handling.
- `packages/shared/src/platform-rules.test.ts`
  - Added focused regression proving punctuation-separated 31 hashtags are rejected and 30 remain accepted.

## Regression coverage (what it proves)

- `apps/app/src/lib/media-metadata.test.ts`
  - Stale out-of-order metadata resolution cannot overwrite a newer file selection.
  - `invalidate()` marks in-flight picks stale.
- `apps/api/src/routes/posts.test.ts`
  - Server rejects TikTok privacy level not allowed by creator_info.
  - Server rejects TikTok duration above creator max and rejects interaction settings disallowed by creator (comments disabled by creator but request leaves comments enabled).
  - Server fails closed (`502`, `OAUTH_FAILED`) when creator-info query cannot be completed.
- `packages/shared/src/platform-rules.test.ts`
  - Punctuation-separated hashtags are counted (`#one,#two,...`), so 31 punctuation-separated tags exceed Instagram limit.
  - 30 punctuation-separated valid hashtags remain accepted.

## Verification (exact commands / actual results)

### Focused tests (fresh run)

Command:

```bash
bun test packages/shared/src/platform-rules.test.ts packages/shared/src/schemas.test.ts apps/app/src/lib/composer-validation.test.ts apps/api/src/routes/posts.test.ts apps/api/src/publishers/publishers.test.ts apps/api/src/routes/social-accounts.test.ts apps/app/src/lib/media-metadata.test.ts apps/api/src/routes/bulk.test.ts
```

Result:

```text
160 pass
0 fail
347 expect() calls
Ran 160 tests across 8 files. [94.00ms]
```

Note: this is the required command set plus `apps/app/src/lib/media-metadata.test.ts` (new guard regression) and `apps/api/src/routes/bulk.test.ts` (touched fixture for TikTok trust-boundary enforcement).

### Typecheck

Command:

```bash
bun run typecheck
```

Actual result (final passing run):

```text
@postinger/app:typecheck: cache miss, executing ae16b23297889796
@postinger/api:typecheck: cache miss, executing 118b11f5a9e54bef
@postinger/shared:typecheck: $ tsc --noEmit
@postinger/app:typecheck: $ tsc --noEmit
@postinger/api:typecheck: $ tsc --noEmit

 Tasks:    6 successful, 6 total
Cached:    4 cached, 6 total
  Time:    3.017s 
```

Cached vs executed: 4 cached, 2 executed fresh (`@postinger/app:typecheck`, `@postinger/api:typecheck`).

Note: first typecheck attempt failed due a TS narrowing issue in the new `media-metadata.test.ts` assertion (`applied` narrowed to `null`); fixed by widening the assertion type and reran typecheck to passing.

### Build

Command:

```bash
bun run build
```

Actual result:

```text
@postinger/website:build: 23:34:41 [build] Complete!
@postinger/app:build: vite v6.4.6 building for production...
@postinger/app:build: transforming...
@postinger/app:build: ✓ 113 modules transformed.
@postinger/app:build: rendering chunks...
@postinger/app:build: computing gzip size...
@postinger/app:build: dist/index.html                   0.46 kB │ gzip:   0.30 kB
@postinger/app:build: dist/assets/index-BoW0sUfj.css   27.22 kB │ gzip:   6.03 kB
@postinger/app:build: dist/assets/index-sZ73986T.js   446.61 kB │ gzip: 123.41 kB
@postinger/app:build: ✓ built in 856ms

 Tasks:    3 successful, 3 total
Cached:    2 cached, 3 total
  Time:    6.65s 
```

Cached vs executed: 2 cached, 1 executed.

### Diff check

Command:

```bash
git diff --check
```

Result: clean (no output, exit code 0).

## Unresolved limitations / notes

- TikTok creator-constraint enforcement is applied at the post-creation (scheduling) trust boundary by querying TikTok creator_info per selected TikTok account. This is fail-closed on creator-info query/decrypt/token failures (returns 502 `OAUTH_FAILED`), which can block scheduling during TikTok API/network outages but prevents bypass of dynamic creator constraints.
- Creator-info constraints are not rechecked at publish time (publisher path unchanged except no new hook); if TikTok creator capabilities change after scheduling, the scheduled options may become invalid at publish time. (No publisher-side refactor added to keep patch narrow.)
- Unrelated pre-existing worktree changes were preserved and not reverted.

## Confirmation

- No commit performed.
- No push performed.
- No merge performed.
- No deploy performed.
- No dependency added.
- No migration added.
