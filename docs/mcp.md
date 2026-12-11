# Postinger MCP Server (MVP)

Postinger exposes an authenticated MCP (Model Context Protocol) server so external MCP clients/agents (ChatGPT, Claude, Gemini, OpenClaw, Hermes, n8n, etc.) can operate Postinger safely on behalf of a workspace.

Postinger is the MCP server. External AI agents are MCP clients. Postinger does **not** store provider credentials for those agents and does **not** call them.

## Endpoint

- Local API: `http://localhost:8789/v1/mcp`
- Production: `https://api.postinger.id/v1/mcp`

Transport: JSON-RPC 2.0 over HTTP `POST` (single endpoint). Send `Content-Type: application/json` and an `Authorization: Bearer <workspace_agent_token>` header.

## Authentication

- Use a **workspace-scoped agent token** (created in App Settings by an owner/admin).
- The raw token is shown **only once** at creation. Store it like a password.
- Postinger stores only a SHA-256 hash of the token.
- Tokens can have scopes: `read`, `draft`, `schedule`.
- Tokens can be revoked; revoked/expired/malformed/unknown tokens are rejected.

Example request shape (do not use a real secret):

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/list",
  "params": {}
}
```

HTTP header:

```http
Authorization: Bearer pst_<your-token-here>
```

## Available Tools

| Tool | Scope | Description |
|---|---|---|
| `list_social_accounts` | `read` | List connected social accounts in the authenticated workspace. Never returns tokens/secrets. |
| `list_posts` | `read` | List workspace posts (filters: status/platform/from/to/limit). |
| `get_content_calendar` | `read` | List scheduled posts for a bounded date range (max 90 days). |
| `get_post_analytics` | `read` | Read persisted published-post metrics, optionally filtered by range, platform, account, or post. Does not trigger a provider sync. |
| `generate_caption` | `draft` | Generate caption using existing Postinger caption generation. |
| `create_draft` | `draft` | Create a draft/scheduled-placeholder post. Does not publish. |
| `schedule_post` | `schedule` | Schedule a valid post (or reschedule existing scheduled post). Reuses existing scheduling validation. |

## Safety / Limits

- MCP cannot create mandatory TikTok or YouTube publishing consent, even if a client sends `publishingConsent.accepted=true`.
- TikTok and YouTube publishing are currently disabled pending completion of interactive reauthorization and provider-specific upload controls. Draft preparation remains available.
- `PUBLISHING_CONSENT_REQUIRED` means interactive authorization is missing; `PUBLISHING_CONSENT_INVALID` means authorization or media identity is invalid. Material changes require a new dashboard authorization.

- Tokens are workspace-scoped; cross-workspace resource IDs are rejected.
- No direct "publish now" MCP tool.
- No social account credential management via MCP.
- No member/token management via MCP.
- No delete operations via MCP.
- Existing Postinger validation, ownership checks, and platform rules remain authoritative.
- Agent actions are audit logged (workspace, actor, token id, action, target, status, error category, timestamp). Raw tokens and provider credentials are never logged.

## n8n

If your n8n version supports an MCP client node/connection over HTTP JSON-RPC, configure it with:

- URL: `https://api.postinger.id/v1/mcp` (or local URL)
- Auth header: `Authorization: Bearer <token>`

Create a token with the minimum scopes needed (e.g. `read` for reporting, `draft`/`schedule` for content workflows).

## Current Limitations (MVP)

- No outbound calls from Postinger to external AI agents.
- No agent marketplace / provider-specific OAuth connectors.
- No direct publish-now tool.
- No billing/paid team plans.
- No advanced custom roles/permission matrix.
- Workspace invite acceptance is token-based (no email delivery flow yet).
