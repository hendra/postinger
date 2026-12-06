# OpenCode Fix Handoff: TASK-PLATFORM-RULES

## Status

Fixes required from the current Codex review. Apply surgical patches only; preserve unrelated working-tree changes and do not commit, push, merge, or deploy.

## Findings to fix

### 1. Discard stale browser media metadata

- **Severity:** Medium
- **Location:** `apps/app/src/pages/Composer.tsx:237-265`
- **Problem:** `onFileChange` awaits `readBrowserMediaMetadata(picked)` and unconditionally stores the result. If a user selects file A and then file B before A's metadata read completes, A's dimensions/duration can be applied to B. This can reject valid media or allow invalid media through the client preflight.
- **Fix:** Add a narrow request/file identity guard. Only apply metadata or metadata-read errors when the result still belongs to the current selected file. Preserve existing file selection and upload behavior.
- **Regression proof:** Add a focused test for out-of-order metadata resolution, or the narrowest equivalent test at the media-metadata/composer boundary.

### 2. Enforce TikTok creator capabilities at the publishing trust boundary

- **Severity:** Medium
- **Locations:** `apps/api/src/lib/post-creation.ts:75-105`, `apps/api/src/publishers/tiktok.ts:11-23`, existing creator-info endpoint in `apps/api/src/routes/social-accounts.ts`
- **Problem:** Static schema validation accepts enum-valid TikTok options without checking the account's dynamic `creator_info` constraints. Direct API/MCP callers can schedule privacy levels unavailable to the creator, exceed the creator's maximum video duration, or request interaction settings disallowed by the account. The Composer UI fetches creator info, but browser validation is not a trust boundary.
- **Fix:** Enforce the dynamic constraints server-side at the narrowest point that has the account token and media/options. Reuse the existing creator-info API contract or shared helper where practical; do not trust client-supplied creator metadata. Fail closed when the creator capability query cannot be completed. Preserve static schema validation and existing localized errors where applicable.
- **Regression proof:** Add focused API/publisher tests covering at least an unavailable privacy level and a duration/disabled-setting violation, plus the creator-info failure path. Do not add a new dependency or migration.

### 3. Count Instagram hashtags across punctuation boundaries

- **Severity:** Low
- **Location:** `packages/shared/src/platform-rules.ts:133-136`
- **Problem:** `countHashtags` only recognizes hashtags at the start of the string or after whitespace. Captions such as `#one,#two` undercount hashtags and can bypass Instagram's 30-hashtag limit.
- **Fix:** Update the shared hashtag matcher to recognize valid hashtag boundaries after punctuation while preserving Unicode letters/numbers/underscore handling and avoiding duplicate counts.
- **Regression proof:** Add a focused test with punctuation-separated hashtags exceeding the limit and verify a valid 30-hashtag caption remains accepted.

## Required verification

Run fresh, focused tests for the changed packages/routes, then the nearest project gates:

```text
bun test packages/shared/src/platform-rules.test.ts packages/shared/src/schemas.test.ts apps/app/src/lib/composer-validation.test.ts apps/api/src/routes/posts.test.ts apps/api/src/publishers/publishers.test.ts apps/api/src/routes/social-accounts.test.ts
bun run typecheck
bun run build
git diff --check
```

Report exact results, including cached versus executed tasks. Inspect the final diff and confirm unrelated changes were preserved.

## Implementation report required

After implementing and verifying the fixes, write or update an implementation report under `.ai/tasks/TASK-PLATFORM-RULES/` containing:

- files changed and the narrow fix for each finding;
- regression tests added and what each proves;
- exact verification commands and actual results;
- any unresolved limitation, especially creator-info/network failure or rollback behavior;
- confirmation that no commit, push, merge, deploy, dependency, or migration was performed.
