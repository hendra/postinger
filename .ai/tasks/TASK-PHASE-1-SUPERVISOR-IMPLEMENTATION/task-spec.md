# Task Specification: TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION

- **Author**: OpenCode (Implementer / Fixer)
- **Status**: IMPLEMENTING
- **Affected Workspaces**: None (superspective TypeScript files)
- **Requires Plan Review**: No (approved architecture from `phase-1-supervisor-review-4.md`)

## 1. Problem & Requirements

Implement the Bun 1.4.4 IPC + Keeper-owned process-group cleanup architecture as approved in `phase-1-supervisor-review-4.md`.

### Medium Correction (Guaranteed SIGKILL)
The implementation must guarantee that Keeper's final `process.kill(0, "SIGKILL")` occurs despite IPC failure or disconnection during cleanup. Requirements:

- Both `SHUTDOWN` IPC messages and IPC disconnection invoke the same idempotent `beginCleanup()` state transition.
- Schedule an independent, bounded Keeper-owned hard-deadline timer before sending group-wide SIGTERM.
- The timer must not depend on IPC availability, CLEANUP_RESULT delivery, Wrangler exit notification, or Supervisor acknowledgment.
- IPC errors must not cancel, reject, or bypass the final SIGKILL operation.
- If cleanup is already running, subsequent SHUTDOWN/disconnect events must not create competing cleanup sequences or cancel the existing deadline.
- At the grace-period deadline, Keeper attempts `process.kill(0, "SIGKILL")` as its final operation.
- No external PID/PGID signaling fallback is permitted.

## 2. Scope

### In Scope
- Implement `smoke-supervisor.ts` at `$EVIDENCE_DIR/smoke-supervisor.ts`
- Implement `smoke-keeper.ts` at `$EVIDENCE_DIR/smoke-keeper.ts`
- Update documentation with Medium lifecycle correction

### Out of Scope
- Root verification (`bun run test`, `bun run typecheck`, `bun run build`)
- Live Wrangler smoke tests
- MCP application changes
- Database resources or production configuration

## 3. Technical Design

### Shared Contracts (`packages/shared`)
None - these are standalone TypeScript files

### API (`apps/api`)
None - supervisor/keeper are separate from API

### Documentation Updates
1. **H2 wording correction** in `phase-1-supervisor-design.md`:
   - Correct: "A descendant that calls `setsid()` leaves the Keeper's PGID/SID containment boundary and becomes leader of a new session/process group"

2. **F6 reconciliation** in `phase-1-completion-plan-reconciliation.md`:
   - Add F6 to preserved decisions list

3. **Medium correction documentation** in `phase-1-completion-plan.md`:
   - Describe the hardened cleanup architecture with independent hard-deadline timer

## 4. Risks, Edge Cases & Security Invariants

- **Process-group signaling**: All signaling must remain Keeper-owned via `process.kill(0, signal)`
- **No PID/PGID fallback**: Supervisor cannot fall back to numeric signaling
- **Atomicity**: Cleanup must be exactly-once despite concurrent SHUTDOWN/disconnect
- **Timer independence**: Hard-deadline timer must fire regardless of IPC state

## 5. Acceptance Criteria

1. [ ] `smoke-supervisor.ts` created at `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-supervisor.ts`
2. [ ] `smoke-keeper.ts` created at `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-keeper.ts`
3. [ ] H2 wording corrected in `phase-1-supervisor-design.md`
4. [ ] F6 added to preserved decisions in `phase-1-completion-plan-reconciliation.md`
5. [ ] Medium lifecycle correction documented in `phase-1-completion-plan.md`

## 6. Verification Plan

- Bun TypeScript compilation: `bun check smoke-supervisor.ts smoke-keeper.ts`
- Focused lifecycle probes for race conditions (not live Wrangler tests)