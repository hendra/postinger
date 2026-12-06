# agent-lsp Skills Reference

This document lists the agent-lsp workflow skills identified for the project.

**Availability:** These skills are usable only when the agent-lsp MCP server is configured and accessible.

## Available Skills

| Skill | Intended use |
|---|---|
| `/lsp-architecture` | Understand codebase architecture |
| `/lsp-concurrency-audit` | Audit concurrency safety |
| `/lsp-cross-repo` | Analyze code across repositories |
| `/lsp-dead-code` | Identify unused code |
| `/lsp-docs` | Look up symbol and API documentation |
| `/lsp-edit-export` | Safely modify exported APIs |
| `/lsp-edit-symbol` | Edit specific symbols |
| `/lsp-explore` | Explore symbols and references |
| `/lsp-extract-function` | Extract functions |
| `/lsp-fix-all` | Apply available diagnostic fixes |
| `/lsp-format-code` | Format code |
| `/lsp-generate` | Generate code and test skeletons |
| `/lsp-impact` | Analyze change impact |
| `/lsp-implement` | Find interface implementations |
| `/lsp-inspect` | Inspect code quality |
| `/lsp-local-symbols` | Explore file-local symbols |
| `/lsp-onboard` | Understand an unfamiliar project |
| `/lsp-refactor` | Perform safe refactoring |
| `/lsp-rename` | Rename symbols safely |
| `/lsp-safe-edit` | Preview and verify edits |
| `/lsp-simulate` | Simulate code changes |
| `/lsp-test-correlation` | Identify related tests |
| `/lsp-understand` | Understand code and dependencies |
| `/lsp-verify` | Verify diagnostics, builds, and tests |

## Usage

When agent-lsp is available:

1. Retrieve the relevant skill instructions using `prompts/get` with the skill name.
2. Follow the retrieved workflow.
3. Verify that each tool call succeeds.
4. Continue running the project's own tests and validation commands.

Do not assume that listing a skill means it is installed or available.
