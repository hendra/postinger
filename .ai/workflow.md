# Multi-Agent Development Workflow

## Objective

Use three AI agents sequentially to plan, implement, and independently review changes.

All agents operate on the same repository and share `AGENTS.md` as the primary project instruction.

## Agent Responsibilities

### 1. Antigravity — Architect / Planner
- Analyze requirements and existing architecture.
- Explore relevant source code.
- Identify implementation risks and dependencies.
- Define acceptance criteria and testing requirements.
- Create task specifications under `.ai/tasks/<TASK-ID>/`.
- Do not modify application source code.

### 2. OpenCode — Implementer / Fixer
- Follow the approved task specification.
- Implement changes and write/update tests.
- Run required verification commands.
- Create an implementation report.
- Fix valid findings from Codex.
- Do not commit, push, or deploy without approval.

### 3. Codex — Principal Engineer / Reviewer
- Review the task specification when plan review is required.
- Independently inspect the actual Git diff.
- Identify bugs, security issues, architectural problems, and missing tests.
- Classify findings as Critical, High, Medium, or Low.
- Do not modify application source code during review.
- Write review reports under the task directory.

## Workflow

1. Human defines the task.
2. Antigravity analyzes the repository and creates `task-spec.md`.
3. Codex reviews the plan for complex or high-risk tasks.
4. Human approves the implementation plan.
5. OpenCode implements the approved specification.
6. OpenCode runs tests, typecheck, build, and relevant migration validation.
7. Codex independently reviews the Git diff.
8. OpenCode fixes valid findings and reruns verification.
9. Codex verifies the fixes when necessary.
10. Human inspects the final changes and approves completion.

## Task Complexity

### Simple
Examples: copy changes, small UI fixes, isolated bug fixes.

- Antigravity planning.
- OpenCode implementation.
- Codex review.

### Medium
Examples: new UI components, API endpoints, isolated feature changes.

- Antigravity planning.
- OpenCode implementation.
- Codex review.

### Complex / High Risk
Examples: database changes, authentication, OAuth, publishing, multi-tenancy, scheduling, architecture changes.

- Antigravity planning.
- Codex plan review.
- Human approval.
- OpenCode implementation.
- Codex independent review.
- OpenCode fixes.
- Final human approval.

## Task Documentation

Each task must have its own directory:

`.ai/tasks/<TASK-ID>/`

Recommended files:

- `task-status.md`
- `task-spec.md`
- `plan-review.md`
- `implementation-report.md`
- `review-report.md`
- `final-report.md`

Only create documents relevant to the task complexity.

## Safety Rules

- Never run multiple agents concurrently in the same working tree.
- Preserve existing user changes.
- Inspect Git status before implementation.
- Do not perform destructive database operations without explicit approval.
- Do not commit, push, merge, or deploy without authorization.
- Review actual Git changes before considering a task complete.
- Human approval is the final gate.
-
