# Repository Guidelines

## Project Structure

This is a Bun/Turbo monorepo:

- `apps/website` — Astro marketing site.
- `apps/app` — Preact/Vite user dashboard.
- `apps/admin` — Preact/Vite admin dashboard.
- `apps/api` — Hono API and Cloudflare Worker cron publisher.
- `packages/shared` — shared Zod schemas, constants, and platform types.
- `packages/db` — Supabase clients, types, migrations, and SQL tests.
- `docs/` — environment notes and implementation plans.

Keep tests beside the code they cover, usually as `*.test.ts` files. Static assets belong in each app's `public/` directory.

## Build, Test, and Development

Run these commands from the repository root:

```bash
bun install                  # Install dependencies
bun run dev                  # Start all Turbo development tasks
bun run test                 # Validate migrations and run all tests
bun run typecheck            # Type-check every workspace
bun run build                # Build every workspace
bun run validate:migrations # Check canonical Supabase migrations
```

Run one service with `bun run dev -w @postinger/api` (API on `8789`), `@postinger/app` (`5173`), `@postinger/admin` (`5174`), or `@postinger/website` (`4321`). Use package-level scripts for focused tests, for example `bun run test -w @postinger/api`.

## Coding Style and Naming

Use TypeScript with two-space indentation, semicolons, and single quotes, matching existing files. Use `camelCase` for variables/functions, `PascalCase` for components/types, and kebab-case for route or document names. Prefer existing shared schemas, API helpers, and publisher abstractions over duplicated logic. Keep secrets out of frontend `.env.*` files; only public `PUBLIC_*` values belong there.

## Testing Guidelines

Tests use Vitest and should be named `*.test.ts`. Add focused tests for validation, authorization/ownership, migration behavior, and provider error handling. Run the narrow package test first, then `bun run test`, `bun run typecheck`, and `bun run build` before handoff.

## Commits and Pull Requests

Use Conventional Commit subjects such as `feat(api): ...`, `fix(db): ...`, or `chore: ...`. Keep commits focused. PRs should explain behavior and affected workspaces, link the relevant issue or plan, list verification commands, and include screenshots for UI changes. Call out migration, secret, OAuth, or deployment changes explicitly.

## Security and Configuration

Use Supabase RLS plus server-side ownership checks. Preserve encrypted OAuth tokens, validated OAuth state, atomic publish claiming, and server-side upload validation. Configure local API secrets in `apps/api/.dev.vars`; consult `docs/environments.md` for environment-specific redirects and deployment settings.
