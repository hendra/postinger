# OpenCode Remediation Report: TASK-PLATFORM-RULES

- **Source**: Codex independent review of the current working-tree diff
- **Implementer**: OpenCode
- **Scope**: Surgical fixes only; preserve unrelated user changes
- **Status**: Fixes required

## Findings to Fix

### 1. Require TikTok music consent at the API boundary

- **Severity**: Medium
- **Location**: `packages/shared/src/schemas.ts:149-158`
- **Problem**: `musicConsent` is optional and validation rejects only explicit `false`. Direct API, MCP, and bulk-import callers can therefore create TikTok posts without consent, while the Composer treats consent as required.
- **Reproduction**: A valid TikTok `platformOptions` object with `privacyLevel` but no `musicConsent` passes `TikTokOptionsSchema` and `createScheduledPost`.
- **Fix**: Make the accepted state explicit: require `musicConsent === true` for TikTok options, with the existing localized error for missing or false consent. Preserve valid Composer requests and add regression coverage for omitted consent.
- **Required tests**: `packages/shared/src/schemas.test.ts`; API or bulk regression if the narrowest existing route test is appropriate.

### 2. Reject PATCH options for platforms not targeted by the post

- **Severity**: Medium
- **Location**: `apps/api/src/routes/posts.ts:182-196`
- **Problem**: PATCH accepts `platformOptions` keys that do not exist in the post's targets, then silently ignores them in the update loop. The create path already rejects this case.
- **Reproduction**: PATCH a Facebook-only scheduled post with `{ platformOptions: { youtube: { ...valid options... } } }`; the request can return success although no YouTube target is updated.
- **Fix**: Validate every supplied platform-options key against `platforms` before caption validation and return the existing `INVALID_INPUT` response for unknown/non-target platforms. Add a focused route regression test.

### 3. Do not report success when target-option persistence fails

- **Severity**: Medium
- **Location**: `apps/api/src/routes/posts.ts:225-235`
- **Problem**: The post row is updated first, but errors from `post_targets.update()` are ignored. A database/RLS/transient failure can leave the post caption changed while platform options remain stale, despite a 200 response.
- **Reproduction**: Make the post update succeed and a target update return an error; PATCH still returns 200 and the target retains its old options.
- **Fix**: Check every target update result. On failure, return the existing internal-error response and prevent a misleading success. Prefer an existing transaction/RPC pattern if available; otherwise keep the patch narrow and document the residual atomicity limitation. Add a regression test proving the failure is surfaced.

## Follow-up Findings From Review

### 4. Restore TikTok bulk-import compatibility without bypassing consent

- **Severity**: High
- **Location**: `apps/api/src/routes/bulk.ts:167-170`; shared TikTok schema boundary
- **Problem**: Bulk still constructs TikTok options without `musicConsent`, so every TikTok CSV row now fails validation after the consent requirement was made mandatory. Existing bulk functionality is deterministically broken.
- **Reproduction**: Submit a CSV row targeting TikTok with a valid `tiktok_privacy`; dry-run reports the row invalid because `musicConsent` is missing.
- **Fix**: Add an explicit TikTok consent column to the bulk template/header/parser and require an affirmative value for TikTok rows. Do not default consent to `true` or bypass `TikTokOptionsSchema`. Update row-key/idempotency handling and add dry-run/import regressions.

### 5. Prevent partial PATCH persistence across multiple targets

- **Severity**: Medium
- **Location**: `apps/api/src/routes/posts.ts:226-254`
- **Problem**: A post row and earlier target rows can be committed before a later target update fails; returning 500 still leaves inconsistent persisted state.
- **Fix**: Use an existing transaction/RPC pattern if available. Otherwise implement narrow compensating rollback for the post row and already-updated target options, and add a multi-target failure regression proving state is restored.

## Scope Boundaries

- Do not refactor publishers, introduce dependencies, add migrations, or clean unrelated generated files.
- Do not alter existing platform limits or error wording unless required to enforce the three findings.
- Preserve the current workspace's unrelated modifications.
- Do not commit, push, merge, or deploy.
- Do not silently accept or infer TikTok consent in bulk imports.

## Verification Required

Run focused proof first:

```text
bun test packages/shared/src/schemas.test.ts apps/api/src/routes/posts.test.ts
bun test apps/api/src/routes/bulk.test.ts
```

Then run the nearest project gates:

```text
bun run typecheck
bun run build
```

Report exact commands and fresh results. Do not claim cached or skipped checks as fresh passes.

## Completion Criteria

- Omitted and false TikTok music consent are rejected at the shared/API boundary.
- PATCH rejects options for non-target platforms.
- PATCH surfaces target-option persistence failures and cannot return a false success.
- TikTok bulk CSV supports explicit consent and valid rows remain importable.
- PATCH multi-target failure does not leave partial persisted state.
- Focused regression tests cover all follow-up cases.
- No unrelated files are changed.
