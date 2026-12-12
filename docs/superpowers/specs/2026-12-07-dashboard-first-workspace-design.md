# Dashboard-First Workspace Design

## Intent

Make the Jadwaloka dashboard easier to scan and faster to use for a social-media operator who needs to understand publishing status, create a post, and move between platform management surfaces quickly.

## Goals

- Make the app shell feel like one coherent product across all existing dashboard routes.
- Make the posting queue the primary working surface with clearer status, metrics, filters, and next actions.
- Add recognizable icons and platform marks without adding a heavy icon dependency.
- Improve responsive behavior for narrow screens and preserve keyboard/focus accessibility.
- Keep the interface fast: local SVG/icons, existing CSS, no remote font or UI-library runtime.

## Non-goals

- No API, database, OAuth, publishing, scheduling, or authorization changes.
- No new analytics data model or charting dependency.
- No redesign of authentication or marketing pages.
- No new application-wide design-system package.

## Visual direction

Use a light neutral canvas, white surfaces, indigo accent, semantic status colors, compact navigation, stronger type hierarchy, restrained borders/shadows, and consistent focus states. The sidebar carries the main navigation on desktop; narrow screens use a compact top bar and horizontally scrollable navigation without hiding the primary create action.

## Interaction direction

Keep existing routes, labels, fetches, mutations, and error handling. Improve presentation only: navigation groups and icons, clearer primary actions, platform/status chips, queue summaries, empty/loading/error states, and consistent page headers. Use inline SVG components with accessible labels/title attributes where an icon is decorative or standalone.

## Constraints

- Follow the current Preact + TypeScript + plain CSS architecture.
- Do not add a dependency for icons or charts.
- Preserve Indonesian product copy and current behavior.
- Preserve existing uncommitted and unrelated files in the worktree.
