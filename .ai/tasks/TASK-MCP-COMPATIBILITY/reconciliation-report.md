# Reconciliation Report: TASK-MCP-COMPATIBILITY

- **Source Reviews (Preserved Untouched)**:
  - [review-report.md](file:///home/hendra/Documents/projects/personal/postinger/.ai/tasks/TASK-MCP-COMPATIBILITY/review-report.md) (Codex Principal Engineer Review — `APPROVED WITH CHANGES`)
  - [reconciliation-review.md](file:///home/hendra/Documents/projects/personal/postinger/.ai/tasks/TASK-MCP-COMPATIBILITY/reconciliation-review.md) (Codex Reconciliation Review — `NOT APPROVED`)
  - [phase-1-final-review.md](file:///home/hendra/Documents/projects/personal/postinger/.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-final-review.md) (Codex Phase 1 Final Review — `NOT APPROVED`)
- **Date**: `2026-12-06`
- **Scope**: Remediation of all Phase 1 blockers in [phase-1-handoff.md](file:///home/hendra/Documents/projects/personal/postinger/.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-handoff.md) and alignment of `implementation-plan.md`, `task-spec.md`, `architecture-assessment.md`, `gap-analysis.md`, and `compatibility-matrix.md`. See [final-remediation-report.md](file:///home/hendra/Documents/projects/personal/postinger/.ai/tasks/TASK-MCP-COMPATIBILITY/final-remediation-report.md) for the blocker-by-blocker audit.

---

## 1. Phase 1 Remediation Summary

Phase 1 is a **bounded, objectively testable Streamable HTTP (`2025-03-26`, `2025-06-18`) + `Origin` validation + static-token + tool-contract (`create_scheduled_post_placeholder`) + tenant-isolation implementation milestone** (`@postinger/api` only, mocked providers, legacy `2024-11-05` HTTP+SSE excluded, zero OAuth, zero DB migrations, zero production deployment, zero production-mutating tests).

---

## 2. Finding Reconciliation Status

| ID | Finding | Updated Status | Resolution & Remaining Gate |
| :--- | :--- | :--- | :--- |
| **C1** | Staging shares prod Supabase/Tigris; mutating tests unsafe | **Mitigated for Phase 1 / Design-Gated for Phase 5** | Phase 1 explicitly excludes all staging/production-mutating tests (mocked Vitest + local `wrangler dev` only). Phase 5 keeps live staging tests read-only by default and blocks mutating tests until isolated Tigris prefixes, cleanup proof, and human approval exist. |
| **C2** | OAuth AS browser/session state machine & token lifecycle | **Design-Updated / Excluded from Phase 1 (Security-Gated)** | Excluded from Phase 1; Phase 4 specifies signed `HttpOnly; Secure; SameSite=Lax` auth-session cookie, verbatim `state`, PKCE `S256`, atomic redemption, refresh rotation, and membership checks. |
| **C3** | CIMD SSRF & DNS rebinding protection | **Design-Updated / Excluded from Phase 1 (Security-Gated)** | Excluded from Phase 1; Phase 4 requires TOCTOU-safe Workers egress + URL/IP/redirect/size/timeout/cache controls. |
| **H1** | SDK recommendation & Workers compatibility | **Resolved for Phase 1** | SDK npm metadata and Workers compatibility are explicitly marked **unverified** (not installed in `apps/api/package.json`, `zod@^3.23.8` mismatch). Phase 1 uses a deterministic Hono Streamable HTTP adapter fallback if a local spike has issues. |
| **H2** | Client compatibility claims overconfident | **Resolved (Hypotheses Labeled)** | `compatibility-matrix.md` marks 0 clients `live-tested` and labels vendor docs as broad reference URLs pending Phase 5 live observation. |
| **H3 / Final-P0-1** | Protocol generations conflated (`2024-11-05` in Streamable HTTP) | **Resolved for Phase 1** | Streamable HTTP (`2025-03-26`, `2025-06-18`) is separated from legacy `2024-11-05` HTTP+SSE (`GET /sse` + `endpoint` event + `POST /messages`). Legacy `2024-11-05` is explicitly **unsupported** in Phase 1. |
| **Final-P0-2** | Mandatory `Origin` validation absent | **Resolved for Phase 1** | Added `mcpOriginValidationMiddleware` at `/v1/mcp` before `agentTokenAuthMiddleware`: missing `Origin` allowed (non-browser clients); malformed/untrusted `Origin` -> `403 Forbidden` across `OPTIONS`, `GET`, `POST`, `DELETE`. |
| **H4** | Resource metadata & OAuth discovery paths | **Design-Updated / Excluded from Phase 1** | Excluded from Phase 1; retained in Phase 3. |
| **H5 / Final-High-1** | Transport conformance & norm/choice separation | **Resolved for Phase 1** | `phase-1-handoff.md` (§4.1) classifies every behavior as Normative, Implementation Choice, or Unsupported; tests include compliant combined `Accept: application/json, text/event-stream`, stateless `tools/list` before `initialize`, and `200` for valid JSON-RPC method errors (`-32601`, `-32602`). |
| **H6** | Rate limiting per-isolate only | **Resolved for Phase 1 (Exposure Blocked)** | `userRateLimit` is documented as in-memory per isolate only; public exposure and OAuth remain blocked until Phase 2. |
| **H7** | OAuth schema/RLS/indexes/cleanup incomplete | **Design-Updated / Excluded from Phase 1** | Excluded from Phase 1; retained in Phase 3. |
| **H8 / Final-High-3** | Tool schemas, `outputSchema`, `create_draft` misleading | **Resolved for Phase 1** | `create_draft` renamed to `create_scheduled_post_placeholder` (`status: 'scheduled'`, `+365 days`, `required: ['caption', 'targetAccountIds']`); `outputSchema` omitted; `structuredContent` gated on `2025-06-18`; `platformOptions` sub-schemas use `additionalProperties: false`. |
| **M1** | Milestone decomposition | **Resolved** | Phase 1 is self-contained; Phases 2–5 are gated. |
| **M2 / Final-High-2** | Tenant isolation & analytics behavior mismatch | **Resolved for Phase 1** | Aligned with `apps/api/src/routes/analytics.ts`: read-filter queries (`get_post_analytics` foreign `accountId`/`postId`) return `200` empty aggregate; write tools reject foreign IDs (`isError: true`) with zero DB writes; `x-workspace-id` ignored. |
| **M3 / Final-Med-1** | Shared-helper extraction regression contract | **Resolved for Phase 1** | Added explicit parity requirement: existing `ai.test.ts`, `posts.test.ts`, and `posts-immediate.test.ts` must remain green and behaviorally identical after extracting `ai-caption.ts` and `post-creation.ts`. |
| **Final-Med-2** | Realistic CORS preflight & `Cache-Control` test | **Resolved for Phase 1** | Added `OPTIONS /v1/mcp` test with `Origin`, `Access-Control-Request-Method`, and all 5 `Access-Control-Request-Headers`, plus `Cache-Control: private, no-store` assertion. |
| **L1 / L2** | Terminology & illustrative client commands | **Resolved** | Consistent 8 platforms / 9 official modes / Grok bots out of scope; client snippets kept as Phase 5 hypotheses. |
