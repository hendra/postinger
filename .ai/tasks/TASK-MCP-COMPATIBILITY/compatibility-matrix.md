# MCP Client & Transport Compatibility Matrix

> **Evidence Classification (Strict)**
> - **`live-tested`**: Executed end-to-end (`initialize` + `tools/list` + `tools/call`) against Postinger `/v1/mcp` with recorded client version, plan, and observed output. **Zero clients are `live-tested` as of `2026-12-06`.**
> - **`source-confirmed`**: Transport/auth requirements noted from vendor documentation (checked `2026-12-06`; broad documentation URLs only, not pinned to specific sections/versions or captured exchanges).
> - **`code-inferred`**: Expected behavior inferred by comparing `source-confirmed` client behavior against Postinger's inspected `apps/api/src/routes/mcp.ts` code.
> - **`unknown`**: Insufficient official documentation or unverified client behavior.
>
> **Support Status**: `Compatible` | `Partially compatible` | `Not compatible` | `Not verified` | `Out of scope` (unofficial wrappers).
> **Note**: Client-specific CLI commands and config snippets are treated as **test hypotheses** until observed in Phase 5 isolated live testing.

## 1. Phase 1 Transport Support Matrix

| Transport / Revision | Specification Reference | Phase 1 Status | Endpoint & Behavior |
| :--- | :--- | :--- | :--- |
| **Streamable HTTP (`2025-06-18`)** | [2025-06-18 Streamable HTTP](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports#streamable-http) | **Supported (Preferred)** | Single `/v1/mcp` endpoint; mandatory `Origin` validation (`403` on untrusted/malformed); `POST` (`application/json` / `text/event-stream` SSE / `406`), `202` notifications, `405` on `GET`/`DELETE`, batching rejected (`400`), `structuredContent` included. |
| **Streamable HTTP (`2025-03-26`)** | [2025-03-26 Streamable HTTP](https://modelcontextprotocol.io/specification/2025-03-26/basic/transports#streamable-http) | **Supported (Fallback)** | Single `/v1/mcp` endpoint; also assumed when `MCP-Protocol-Version` header is omitted; `structuredContent` omitted; batching rejected (`400` implementation choice). |
| **Legacy HTTP+SSE (`2024-11-05`)** | [2024-11-05 HTTP+SSE](https://modelcontextprotocol.io/specification/2024-11-05/basic/transports#http-with-sse) | **Unsupported (Excluded)** | Two-endpoint `GET /sse` + `endpoint` event + `POST /messages` is NOT implemented in Phase 1. `initialize` with `2024-11-05` counter-offers `2025-06-18`; `MCP-Protocol-Version: 2024-11-05` returns `400`. |
| **Future (`2025-11-25`, `2026-07-28`)** | N/A | **Out of Scope** | `initialize` counter-offers `2025-06-18`; `MCP-Protocol-Version` returns `400`. |

## 2. Target Client Scope (8 Requested Platforms; Grok & Claude Split by Official Mode)

| # | Client / Mode | Remote / Local | Supported Transports (`source-confirmed`) | Auth Methods (`source-confirmed`) | Current Postinger Status | Evidence Level | Missing Requirements / Risks |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | **ChatGPT** (Custom Connectors: Business/Enterprise/Edu & Dev Mode) | Remote HTTPS required | Streamable HTTP, SSE | OAuth 2.1 (PKCE `S256`, RFC 9728 PRM, RFC 8414, CIMD/DCR, RFC 8707) | **Not compatible** | `source-confirmed` | Blocked on Phases 2–4 (OAuth 2.1, PRM, CIMD/DCR) + Phase 1 Streamable HTTP |
| **2a** | **Claude Web (`claude.ai`) & Desktop Custom Connectors** | Remote HTTPS required | Streamable HTTP, SSE | OAuth 2.1 or UI `static_headers` | **Not compatible** (OAuth); **Partially compatible** (UI static header) | `source-confirmed` / `code-inferred` | Phase 1 Streamable HTTP (`405`/`Accept`) + Phases 2–4 (OAuth) |
| **2b** | **Claude Desktop (`claude_desktop_config.json`)** | Local `stdio` only | `stdio` natively; remote via `npx mcp-remote` bridge | Bridge `--header` or OAuth | **Partially compatible** (via bridge) | `source-confirmed` / `code-inferred` | Phase 1 Streamable HTTP |
| **3** | **Claude Code** | Local (`stdio`) & Remote | Streamable HTTP, SSE, `stdio` | Static Bearer header or OAuth 2.1 | **Partially compatible** (static header); **Not compatible** (OAuth) | `source-confirmed` / `code-inferred` | Phase 1 Streamable HTTP; Phases 2–4 for OAuth |
| **4** | **OpenAI Codex** (CLI / IDE / Desktop) | Local (`stdio`) & Remote | Streamable HTTP, `stdio` | Static Bearer (`bearer_token_env_var` / `http_headers`) or OAuth 2.1 | **Partially compatible** (static token); **Not compatible** (OAuth) | `source-confirmed` / `code-inferred` | Phase 1 Streamable HTTP; Phases 2–4 for OAuth |
| **5** | **Cursor** | Local (`stdio`) & Remote | Streamable HTTP, SSE, `stdio` | Static `headers` or OAuth 2.1 | **Partially compatible** (static header); **Not compatible** (OAuth) | `source-confirmed` / `code-inferred` | Phase 1 Streamable HTTP; Phases 2–4 for OAuth |
| **6a** | **Grok Consumer App (`grok.com/connectors`)** | Remote HTTPS | Streamable HTTP, SSE | Interactive UI OAuth | **Not compatible** / **Not verified** | `source-confirmed` | Phases 2–4 (OAuth 2.1) + live test |
| **6b** | **xAI API (Responses API / xAI SDK / Vercel AI SDK)** | Remote HTTPS | Streamable HTTP, SSE | Static `authorization` token / `extra_headers` | **Partially compatible** | `source-confirmed` / `code-inferred` | Phase 1 Streamable HTTP + `platformOptions` schema alignment |
| **6c** | **Third-Party Grok Bots** | Varies | No standardized MCP client | N/A | **Out of scope** | `unknown` | Unofficial wrappers lack standard MCP client guarantees |
| **7** | **OpenClaw** | Local (`stdio`) & Remote | Streamable HTTP, SSE, `stdio` | Static `headers` or OAuth | **Not verified** | `source-confirmed` / `code-inferred` | Phase 1 Streamable HTTP + live verification |
| **8** | **Hermes Agent** (Nous Research `hermes-agent`) | Local (`stdio`) & Remote | Streamable HTTP, SSE, `stdio` | Static `headers` or OAuth | **Not verified** | `source-confirmed` / `code-inferred` | Phase 1 Streamable HTTP + live verification |
| **9a** | **n8n (`MCP Client` & `MCP Client Tool` — Bearer/Header)** | Remote HTTPS | Streamable HTTP, SSE | Static Bearer / Headers | **Partially compatible** | `source-confirmed` / `code-inferred` | Phase 1 Streamable HTTP + `create_scheduled_post_placeholder`/`platformOptions` schema alignment |
| **9b** | **n8n (`MCP OAuth2` Credential — Cloud & Self-Hosted)** | Remote HTTPS | Streamable HTTP, SSE | OAuth 2.1 (DCR / CIMD) | **Not compatible** | `source-confirmed` | Phases 2–4 (OAuth 2.1 + PRM + CIMD/DCR) |

---

## 3. Reference URLs (Broad Vendor Docs — Checked `2026-12-06`; Not Live-Verified)

- **MCP Specifications**:
  - `https://modelcontextprotocol.io/specification/2024-11-05/basic/transports#http-with-sse`
  - `https://modelcontextprotocol.io/specification/2025-03-26/basic/transports#streamable-http`
  - `https://modelcontextprotocol.io/specification/2025-06-18/basic/transports#streamable-http`
  - `https://modelcontextprotocol.io/specification/2025-06-18/basic/lifecycle`
  - `https://modelcontextprotocol.io/specification/2025-06-18/server/tools`
- **RFC 8414 / 7636 / 7591 / 8707 / 9728**: `https://www.rfc-editor.org/rfc/rfc8414`, `rfc7636`, `rfc7591`, `rfc8707`, `rfc9728`
- **Vendor Docs**: `https://platform.openai.com/docs/`, `https://docs.anthropic.com/`, `https://support.claude.com/`, `https://developers.openai.com/codex/mcp/`, `https://docs.cursor.com/context/model-context-protocol`, `https://docs.x.ai/docs/guides/tools/remote-mcp-tools`, `https://docs.openclaw.ai/`, `https://hermes-agent.nousresearch.com/docs/`, `https://docs.n8n.io/integrations/builtin/cluster-nodes/sub-nodes/n8n-nodes-langchain.toolmcp/`, `https://docs.n8n.io/integrations/builtin/credentials/mcp-oauth2/`
