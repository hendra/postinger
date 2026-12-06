# Task Specification: <TASK-ID> — <Title>

- **Author**: Antigravity (Architect / Planner)
- **Status**: DRAFT | READY_FOR_REVIEW | APPROVED
- **Affected Workspaces**: `<e.g. @postinger/shared, @postinger/db, @postinger/api, @postinger/app>`
- **Requires Plan Review**: Yes | No

## 1. Problem & Requirements
<!-- Describe the user/business requirement and verified current behavior in the repo. -->

## 2. Scope
### In Scope
- ...

### Out of Scope
- ...

## 3. Technical Design
### Shared Contracts (`packages/shared`)
- Schemas, constants, and `MESSAGES_ID` additions/changes (or `None`).

### Database & RLS (`packages/db`)
- Canonical migration `packages/db/supabase/migrations/<NNNN>_<name>.sql` (or `None`).
- RLS policies, column grants, indexes, RPCs, `packages/db/src/types.ts`, and `scripts/validate-migrations.mjs` updates.

### API (`apps/api`)
- Routes, middleware (`authMiddleware`, `workspaceMiddleware`, `userRateLimit`), validation, error handling, and background/cron impact.

### Frontend (`apps/app`, `apps/admin`, `apps/website`)
- Pages, components, SWR keys, validation reuse, and Indonesian UI copy.

## 4. Risks, Edge Cases & Security Invariants
- Workspace/tenant isolation & ownership checks:
- Token/secret handling & error redaction:
- Concurrency / idempotency / rate limits:
- Backward compatibility:

## 5. Acceptance Criteria
1. [ ] ...
2. [ ] ...

## 6. Verification Plan
- `bun run validate:migrations` (if migrations changed)
- `bun run test`
- `bun run typecheck`
- `bun run build`
- Focused tests: `<list specific test files/scenarios>`
