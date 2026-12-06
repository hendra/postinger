# Repository Guidelines

## 1. Project Overview

This repository is a Bun/Turbo monorepo for Postinger, a social media publishing platform.

### Architecture

- `apps/website` — Astro marketing website.
- `apps/app` — Preact/Vite user dashboard.
- `apps/admin` — Preact/Vite admin dashboard.
- `apps/api` — Hono API and Cloudflare Worker cron publisher.
- `packages/shared` — Shared Zod schemas, constants, and platform types.
- `packages/db` — Supabase clients, database types, migrations, and SQL tests.
- `docs/` — Architecture documentation, environment notes, and implementation plans.
- `.ai/` — AI agent workflow, shared project context, task specifications, and review reports.

This is a multi-application architecture with shared packages. Changes to shared packages may affect multiple applications.

Always understand the dependencies and affected workspaces before modifying shared functionality.

## 2. Core Engineering Principles

All development agents must follow these principles:

1. Understand before implementing. Inspect the existing codebase, architecture, and relevant documentation before making changes.
2. Follow existing patterns. Prefer established abstractions, conventions, and utilities over introducing alternative implementations.
3. Keep changes focused. Implement only what is necessary to satisfy the requested requirements.
4. Avoid unnecessary refactoring. Do not rewrite working modules or introduce unrelated improvements.
5. Maintain consistency. Follow existing architecture, naming, error handling, and coding conventions.
6. Preserve backward compatibility unless explicitly instructed otherwise.
7. Prioritize correctness, security, maintainability, and reliability over implementation speed.
8. Never invent existing functionality, database structures, API contracts, or business rules.
9. Never claim implementation or verification is complete without actual evidence.
10. Report limitations, assumptions, and unresolved issues honestly.

When requirements conflict with existing architecture or security constraints, explain the conflict and propose a solution before proceeding.

## 3. AI Agent Responsibilities

This repository uses three AI coding agents with separate responsibilities.

### Antigravity — Architect / Planner

Primary responsibilities:

- Analyze user requirements.
- Explore the existing repository.
- Understand relevant application architecture and dependencies.
- Identify affected modules and workspaces.
- Design technical solutions.
- Identify implementation risks and edge cases.
- Define acceptance criteria.
- Produce structured implementation specifications.

Default restrictions:

- Do not modify application source code.
- Do not modify database migrations.
- Do not implement features unless explicitly assigned.
- Do not assume an architecture without inspecting the repository.

Primary deliverable:

`.ai/tasks/<TASK-ID>/task-spec.md`

### OpenCode — Implementer / Fixer

Primary responsibilities:

- Implement approved specifications.
- Modify application source code and database migrations when required.
- Write and update tests.
- Run relevant verification commands.
- Fix implementation defects and valid review findings.
- Produce implementation and completion reports.

Requirements:

- Follow the approved task specification.
- Inspect existing code before modifying it.
- Keep implementation within the approved scope.
- Report deviations from the specification.
- Never hide failing tests or incomplete work.

Default restrictions:

- Do not silently expand task scope.
- Do not modify unrelated modules.
- Do not weaken security controls to make implementation easier.
- Do not commit, push, deploy, or perform destructive operations unless explicitly authorized.

Primary deliverables:

- Application code changes.
- `.ai/tasks/<TASK-ID>/implementation-report.md`
- `.ai/tasks/<TASK-ID>/final-report.md`

### Codex — Principal Engineer / Independent Reviewer

Primary responsibilities:

- Review implementation specifications when requested.
- Challenge architectural decisions and assumptions.
- Independently inspect actual Git changes.
- Identify functional defects, security issues, regressions, and missing tests.
- Execute relevant verification commands independently when possible.
- Validate implementation against acceptance criteria.

Default restrictions:

- Code reviews are read-only.
- Do not modify application source code during review.
- Do not approve changes solely because tests pass.
- Do not report speculative issues as confirmed defects.
- Do not introduce subjective refactoring requirements.

Primary deliverables:

- `.ai/tasks/<TASK-ID>/plan-review.md`
- `.ai/tasks/<TASK-ID>/review-report.md`

### Human Approval

The repository owner is the final decision-maker.

No agent may independently approve production deployment, destructive database operations, or other explicitly restricted actions.

## 4. Task Documentation and Handoffs

All agents must use the shared task documentation when a task is managed through the multi-agent workflow.

Recommended structure:

```text
.ai/
├── AGENTS.md
├── workflow.md
├── context/
│   ├── architecture.md
│   ├── business-rules.md
│   ├── database.md
│   ├── security.md
│   └── testing.md
├── templates/
│   ├── task-spec.md
│   ├── plan-review.md
│   ├── implementation-report.md
│   └── review-report.md
└── tasks/
    └── TASK-001/
        ├── task-status.md
        ├── task-spec.md
        ├── plan-review.md
        ├── implementation-report.md
        ├── review-report.md
        └── final-report.md
```

Rules:

1. Read the relevant task specification before implementation.
2. Read the plan review before implementing tasks that require plan approval.
3. Do not silently change approved requirements.
4. Document significant implementation deviations.
5. Keep task reports factual and concise.
6. Never overwrite another agent's deliverables without authorization.
7. Update task status only when the corresponding work has actually been completed.
8. Do not modify an active task specification to make an incomplete implementation appear compliant.

For complex or high-risk tasks, implementation must not begin until the plan has been reviewed and approved.

For simple tasks, plan review may be skipped.

## 5. Project Structure

This is a Bun/Turbo monorepo.

- `apps/website` — Astro marketing site.
- `apps/app` — Preact/Vite user dashboard.
- `apps/admin` — Preact/Vite admin dashboard.
- `apps/api` — Hono API and Cloudflare Worker cron publisher.
- `packages/shared` — Shared Zod schemas, constants, and platform types.
- `packages/db` — Supabase clients, types, migrations, and SQL tests.
- `docs/` — Environment notes and implementation plans.
- `.ai/` — AI agent instructions, context, and task documentation.

Additional conventions:

- Keep tests beside the code they cover, usually as `*.test.ts`.
- Static assets belong in each application's `public/` directory.
- Keep shared business logic in appropriate shared packages when multiple applications need it.
- Avoid introducing cross-workspace dependencies that create unnecessary coupling.
- Follow existing package boundaries and import conventions.

Before changing a shared package, identify all affected consumers.

## 6. Build, Test, and Development

Run commands from the repository root unless a package-specific command is required.

### Installation

```bash
bun install
```

### Development

```bash
bun run dev
```

Run individual applications:

```bash
bun run dev -w @postinger/api
bun run dev -w @postinger/app
bun run dev -w @postinger/admin
bun run dev -w @postinger/website
```

Default development ports:

- API: `8789`
- App: `5173`
- Admin: `5174`
- Website: `4321`

### Verification

```bash
bun run validate:migrations
bun run test
bun run typecheck
bun run build
```

### Testing a Specific Workspace

For example:

```bash
bun run test -w @postinger/api
```

Use package-level commands when investigating or validating focused changes.

Always inspect the relevant `package.json` scripts before assuming a command exists.

Do not invent scripts or modify package scripts merely to make a verification command succeed.

### Verification Requirements

Before implementation handoff:

1. Run focused tests for modified functionality.
2. Run relevant workspace tests.
3. Run migration validation when database migrations are changed.
4. Run type checking.
5. Run linting if an applicable script exists.
6. Run the production build for affected workspaces or the full repository when appropriate.

For substantial changes, run the full verification suite:

```bash
bun run test
bun run typecheck
bun run build
```

Report every failed, skipped, or unavailable check.

Never report a passing verification result without executing the corresponding command.

## 7. Coding Style and Naming

Use TypeScript and follow existing project conventions.

Default style:

- Two-space indentation.
- Semicolons.
- Single quotes.
- `camelCase` for variables and functions.
- `PascalCase` for components and types.
- kebab-case for route and document names.

Additional rules:

- Prefer explicit and meaningful types.
- Use existing Zod schemas for runtime validation.
- Reuse existing API helpers and shared abstractions.
- Avoid unnecessary dependencies.
- Avoid duplicated business logic.
- Keep functions focused and maintainable.
- Handle expected errors explicitly.
- Avoid unsafe type assertions and unnecessary `any`.
- Do not suppress TypeScript or lint errors without a justified reason.

Follow the conventions of the existing module when they differ from these defaults.

## 8. Application Architecture and Integration

### Frontend Applications

- `apps/website`
- `apps/app`
- `apps/admin`

Respect the separation between marketing, user dashboard, and administration.

Do not expose server-side secrets in frontend applications.

Only explicitly public `PUBLIC_*` configuration values belong in frontend environment variables.

Do not implement privileged operations directly in frontend applications.

### API Application

- `apps/api`

Use Hono routing and existing API middleware and service abstractions.

Requirements:

- Validate incoming requests.
- Enforce authentication and authorization.
- Validate tenant and resource ownership.
- Return consistent error responses.
- Avoid duplicating business logic.
- Handle external provider failures.
- Keep sensitive operations server-side.

### Shared Packages

- `packages/shared`
- `packages/db`

Changes to shared schemas, types, and database abstractions must preserve compatibility across consuming workspaces.

Update dependent applications and tests when shared contracts change.

## 9. Database and Supabase Security

Database changes require particular care.

### Database Migrations

- Follow existing migration conventions.
- Inspect the current schema before creating migrations.
- Use forward-only, versioned migrations.
- Do not silently modify previously applied migrations.
- Do not introduce destructive schema changes without explicit approval.
- Consider existing production data and backward compatibility.
- Validate canonical migrations using `bun run validate:migrations`.
- Update database types and relevant SQL tests when necessary.

Never reset, drop, truncate, or overwrite a remote database unless explicitly authorized.

Never assume a migration has been applied just because its SQL file exists.

### Row Level Security

- Preserve Supabase RLS.
- Every tenant-owned resource must have appropriate access controls.
- Never disable RLS as a workaround.
- Never trust frontend-provided tenant IDs or ownership claims.
- Enforce authorization on the server side.
- Validate ownership before accessing or modifying protected resources.
- Add or update RLS tests for authorization changes.

Test both authorized and unauthorized access paths.

### Database Integrity

- Preserve foreign key relationships.
- Consider uniqueness and concurrency constraints.
- Use transactions where appropriate.
- Handle partial failures safely.
- Avoid duplicate records and inconsistent states.
- Consider concurrent requests and background jobs.

## 10. Social Media Publishing and OAuth Security

Social media publishing and account integrations are critical application functionality.

Preserve the following security and reliability requirements:

### OAuth

- Preserve validated OAuth state.
- Validate redirect URIs.
- Protect OAuth callback flows.
- Encrypt stored OAuth access and refresh tokens.
- Never expose provider tokens to frontend clients.
- Handle token expiration and refresh failures safely.
- Avoid logging sensitive OAuth information.

### Publishing

- Preserve atomic publish claiming.
- Prevent duplicate publishing where possible.
- Handle provider rate limits and temporary failures.
- Implement appropriate retry and failure handling.
- Preserve publishing state consistency.
- Handle concurrent publishing attempts safely.
- Keep provider-specific behavior isolated in appropriate abstractions.

### Uploads

- Validate file types and sizes server-side.
- Do not trust client-provided MIME types.
- Validate upload permissions and ownership.
- Prevent unauthorized file access.
- Never expose private storage credentials.

### Scheduled Publishing

- Preserve reliable scheduling and execution behavior.
- Consider duplicate cron execution and concurrent workers.
- Ensure scheduled content is claimed atomically.
- Handle missed executions and provider failures.
- Preserve tenant isolation.
- Avoid relying solely on frontend scheduling behavior.

Do not weaken existing publishing guarantees without an explicitly reviewed architectural decision.

## 11. Cloudflare and Environment Configuration

Consult `docs/environments.md` before modifying environment-specific configuration.

Important rules:

- Keep local API secrets in `apps/api/.dev.vars`.
- Never commit secrets, credentials, or private keys.
- Do not expose server-side environment variables to frontend bundles.
- Preserve environment-specific OAuth redirects.
- Follow existing Cloudflare Worker configuration.
- Preserve required compatibility settings and runtime constraints.
- Consider Worker CPU and execution limits.
- Avoid unnecessary synchronous or expensive operations in request handlers and scheduled jobs.

Do not change production deployment configuration without explicit authorization.

## 12. Testing Guidelines

Tests use Vitest and should generally be named `*.test.ts`.

Add or update tests for relevant changes, especially:

- Request validation.
- Business logic.
- Authorization and resource ownership.
- Tenant isolation.
- Database migration behavior.
- RLS policies.
- OAuth state validation.
- Token refresh and expiration.
- Social media provider errors.
- Publishing retries and duplicate prevention.
- Scheduled job execution.
- Upload validation.
- API error handling.

### Testing Principles

- Test successful scenarios.
- Test invalid input.
- Test unauthorized access.
- Test missing resources.
- Test external provider failures.
- Test important edge cases.
- Test concurrency-sensitive behavior where applicable.
- Avoid tests that only reproduce implementation details.

Do not weaken or remove existing tests just to make a build pass.

When a defect is fixed, add a regression test whenever practical.

## 13. Security and Secrets

Security is mandatory across all workspaces.

- Never commit `.env` files containing secrets.
- Never expose credentials in frontend code.
- Never log access tokens, refresh tokens, passwords, or secrets.
- Validate all untrusted input.
- Enforce authentication and authorization server-side.
- Protect tenant boundaries.
- Use secure handling of uploaded files.
- Preserve existing encryption and cryptographic controls.
- Avoid introducing unsafe SQL or command execution.
- Never bypass security controls for development convenience.

If a potential security vulnerability is discovered, document it and prioritize remediation.

## 14. Git and Change Management

Before making changes:

```bash
git status
git diff
```

Understand existing uncommitted changes before editing anything.

Rules:

1. Never discard existing user changes.
2. Never overwrite unrelated modifications.
3. Never use destructive Git commands without explicit authorization.
4. Keep changes focused on the task.
5. Inspect the final diff before reporting completion.
6. Do not commit, push, rebase, or merge unless explicitly authorized.
7. Do not modify generated files unnecessarily.
8. Report unexpected changes in the working tree.

Use Conventional Commit subjects:

```text
feat(api): add publishing endpoint
fix(db): correct tenant ownership policy
fix(app): handle expired sessions
chore(shared): update platform types
```

Keep commits focused.

## 15. Code Review Standards

Independent code reviews must inspect actual source changes, not just implementation reports.

Review priorities:

### Critical

- Authentication or authorization bypass.
- Cross-tenant data exposure.
- Secret or credential leakage.
- Data loss or serious data corruption.
- Security vulnerabilities.

### High

- Broken business logic.
- Incorrect publishing behavior.
- Database integrity issues.
- OAuth failures.
- Race conditions causing duplicate or lost operations.
- Major regressions.

### Medium

- Missing error handling.
- Missing important edge cases.
- Performance problems.
- Insufficient test coverage.
- Backward compatibility problems.

### Low

- Maintainability concerns.
- Unnecessary complexity.
- Minor consistency issues.

Every actionable finding must include:

- Severity.
- File and line reference.
- Actual problem.
- Conditions required to reproduce it.
- Recommended solution.

Avoid speculative findings and subjective style preferences.

A passing test suite does not automatically mean an implementation is correct.

## 16. Implementation Completion Report

Every substantial implementation must provide a concise report.

Required format:

```markdown
# Implementation Report

## Summary
What was implemented.

## Files Changed
List created, modified, and deleted files.

## Technical Decisions
Important implementation decisions.

## Database Changes
Migrations, schema changes, RLS, or none.

## Tests Added
List new or updated tests.

## Verification Results
Commands executed and actual results.

## Known Limitations
Remaining issues or incomplete functionality.

## Deviations
Differences from the approved specification.

## Status
IMPLEMENTED / PARTIALLY IMPLEMENTED / BLOCKED
```

Code reviewers must provide a separate review report and final verdict.

## 17. Final Quality Standards

Before marking a task complete, confirm:

- [ ] Requirements and acceptance criteria are satisfied.
- [ ] Implementation follows existing architecture.
- [ ] No unrelated changes were introduced.
- [ ] Security and authorization are preserved.
- [ ] Database integrity and tenant isolation are maintained.
- [ ] Relevant tests were added or updated.
- [ ] Required verification commands were executed.
- [ ] No unresolved critical or high-severity findings remain.
- [ ] Final Git diff was inspected.
- [ ] Known limitations are documented.
- [ ] Human approval is obtained when required.

A task is not complete simply because the code has been written.

It is complete when the implementation has been verified against its requirements and outstanding risks have been explicitly addressed.

## Code Intelligence — agent-lsp

When the `agent-lsp` MCP server is available, use its code intelligence
tools and workflow skills for code exploration, impact analysis,
refactoring, and verification.

### Before Editing
- Use `blast_radius` to understand the impact of changes.
- Explore relevant symbols, references, and dependencies.
- Use `preview_edit` before applying supported edits.

### After Editing
- Run `get_diagnostics` to identify code issues.
- Run the relevant build and test commands.
- Use `/lsp-verify` for comprehensive verification when appropriate.

### Workflow Skills
Use the relevant agent-lsp workflow skill when applicable.
See `.ai/tooling/agent-lsp.md` for the available skills and descriptions.

### Important
- Only use agent-lsp tools when the MCP server is available.
- Do not assume a tool or skill executed successfully without its result.
- Do not replace project-specific test and validation commands with
  generic agent-lsp verification.
- Preserve existing project architecture and coding conventions.
