# Code Review: TASK-PLATFORM-RULES

## Verdict

Changes require fixes before approval. The shared validation and PATCH remediation are generally covered by focused tests, but the Composer implementation does not expose the state it builds and PATCH can report success when target discovery fails.

## Findings

### High — TikTok and per-platform compliance controls are not usable in Composer

Locations: `apps/app/src/pages/Composer.tsx:104-131`, `apps/app/src/pages/Composer.tsx:403-406`, `apps/app/src/pages/Composer.tsx:651-755`

The implementation creates state and submit payloads for `ttCommercial`, `ttMusicConsent`, YouTube made-for-kids/tags, Pinterest title/alt text, Threads controls, Instagram alt text, and per-platform captions. However, the JSX never renders inputs for those states, never renders `platformTabs`/`activePlatformTab`, and the existing Threads panel explicitly says there are no additional options. TikTok music consent therefore remains `false` forever, while `onSubmit` always sends `musicConsent: false`; Composer validation blocks every TikTok submission. The creator-info response is fetched, but the fixed privacy options and interaction toggles are not constrained by the returned creator capabilities.

This fails the core Buffer-style Composer and TikTok app-review requirements. Render the controls/tabs and bind them to the existing state, or remove the state and scope the feature differently; ensure creator-info constraints are enforced in the UI and at the API boundary where required.

### Medium — PATCH ignores errors while loading target rows

Location: `apps/api/src/routes/posts.ts:174-179`

The `post_targets` query destructures only `data` and ignores its `error`. If that query fails, `targetList` becomes empty, `platforms` becomes empty, and a PATCH containing `platformOptions` can still update the post row and return 200 without updating any target options. This is another false-success/inconsistent-state path, distinct from the covered target-update failure.

Handle the query error with the existing internal-error response before validating or updating the post, and add a regression that makes target discovery fail.

### Low — Modified test files contain trailing whitespace

Locations: `apps/api/src/routes/social-accounts.test.ts:234`, `:275`, `:286`, `:308`

`git diff --check` reports trailing whitespace in the changed test file. Clean it before handoff.

## Verification

- `bun test packages/shared/src/platform-rules.test.ts packages/shared/src/schemas.test.ts apps/api/src/routes/posts.test.ts apps/api/src/routes/bulk.test.ts apps/api/src/publishers/publishers.test.ts apps/app/src/lib/composer-validation.test.ts` — 138 passed, 0 failed.
- `bun run typecheck` — 6 successful; all 6 task results were cache hits.
- `bun run build` — 3 successful; all 3 task results were cache hits.
- `git diff --check` — failed on the four trailing-whitespace locations above.

## Scope note

No application source was modified during this review.
