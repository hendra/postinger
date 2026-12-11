# Code Review and Remediation Policy

## Objective

Deliver production-ready, maintainable, secure, and tested software without unnecessary review cycles, excessive token consumption, or scope expansion.

Prioritize verified correctness and feature completion over theoretical perfection.

## Comprehensive Code Review

When performing a code review:

- Inspect the complete change set and relevant affected code paths.
- Understand the requirements, acceptance criteria, architecture, and existing project conventions.
- Review all applicable categories before returning findings.
- Do not stop after discovering the first defect or blocker.
- Inspect related callers, dependencies, consumers, and integration boundaries.
- Identify root causes and search for other instances of the same defect pattern.
- Evaluate functional correctness, security, authorization, validation, concurrency, database integrity, error handling, performance, compatibility, regressions, and test coverage.
- Run relevant automated checks when available.
- Consolidate all discovered actionable findings into one comprehensive report.

## Finding Requirements

Every finding must include:

- Severity.
- File and line reference.
- Description of the actual defect.
- Evidence or a reproducible failure scenario.
- Root cause.
- Expected behavior.
- Affected code paths.
- Recommended remediation.
- Whether the finding blocks release.

Do not report speculative defects without a credible failure scenario.

Do not classify subjective preferences, unnecessary abstractions, stylistic alternatives, or unrelated technical debt as release blockers.

Group findings that share the same root cause.

## Remediation Requirements

When fixing review findings:

- Address all actionable findings in a single remediation pass where practical.
- Fix root causes rather than isolated symptoms.
- Search the affected codebase for equivalent defect patterns.
- Fix related instances within the authorized task scope.
- Preserve existing behavior and public contracts unless changes are explicitly required.
- Add regression tests covering the reported defect and relevant equivalent scenarios.
- Perform a comprehensive self-review before requesting independent verification.
- Run applicable tests, type checking, linting, and build validation.
- Do not introduce unrelated refactoring or architectural changes.

## Final Verification

The final reviewer must:

- Verify every previously reported actionable finding.
- Inspect the remediation diff and affected execution paths.
- Confirm regression tests adequately cover the defects.
- Check whether remediation introduced new defects.
- Report any newly discovered, evidence-backed release blockers.
- Avoid restarting an unrestricted review of the entire codebase.
- Avoid reopening resolved findings without new evidence.
- Avoid introducing new requirements or changing acceptance criteria.

## Review Cycle Limits

The default workflow is:

1. Implement and self-review.
2. Perform one comprehensive independent review.
3. Remediate all actionable findings.
4. Perform one targeted final verification.
5. Complete the task.

Additional remediation and verification cycles are allowed only when a confirmed release-blocking defect remains or a material regression has been introduced.

If repeated blockers indicate a fundamentally flawed implementation, stop the incremental remediation cycle and reassess the underlying design.

## Definition of Done

A task is complete when:

- Acceptance criteria are satisfied.
- No known unresolved Critical or High defects remain within the task scope.
- No unresolved Medium defects materially compromise correctness, security, data integrity, or required behavior.
- Relevant automated checks pass.
- Reported release-blocking defects have regression coverage where practical.
- No known material regressions remain.
- Accepted residual risks and deferred findings are documented concisely.

Do not continue reviewing solely to discover optional improvements.

Do not require additional planning documents, reconciliation reports, or approval cycles unless genuinely necessary.

Once the definition of done is satisfied, stop.

## Final Verdict

Return exactly one verdict:

- **APPROVED** — Ready to merge.
- **APPROVED WITH FOLLOW-UPS** — Ready to merge with non-blocking improvements deferred.
- **BLOCKED** — Confirmed release-blocking defects remain.

For a blocked verdict, report all known blockers together with supporting evidence.

Approval means the implementation satisfies the defined release criteria, not that the software is guaranteed to contain zero defects.
