# Code Review Report: <TASK-ID> — <Title>

- **Reviewer**: Codex (Principal Engineer / Independent Reviewer)
- **Target**: `<branch / commit SHA / PR #>`
- **Spec Reference**: `.ai/tasks/<TASK-ID>/task-spec.md`
- **Verdict**: APPROVED | CHANGES_REQUIRED | BLOCKED

## Summary
<!-- Concise assessment of the actual diff against acceptance criteria and engineering standards. -->

## Findings
<!-- Every actionable finding must include Severity, File & Line, Problem, Reproduction, and Recommended Fix. -->

### Critical / High
- **[Severity]** `<path:line>` — **Problem:** ... **Reproduction:** ... **Fix:** ...

### Medium / Low
- **[Severity]** `<path:line>` — **Problem:** ... **Reproduction:** ... **Fix:** ...

## Acceptance Criteria Check
- [ ] Requirement 1: `<PASS | FAIL | NOT_VERIFIED>`
- [ ] Requirement 2: `<PASS | FAIL | NOT_VERIFIED>`

## Independent Verification Results
- `bun run validate:migrations`: `<PASS | FAIL | NOT_RUN>`
- `bun run test`: `<PASS | FAIL | NOT_RUN>`
- `bun run typecheck`: `<PASS | FAIL | NOT_RUN>`
- `bun run build`: `<PASS | FAIL | NOT_RUN>`
