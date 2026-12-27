# Incremental migration to React

Status: superseded by [ADR 0061](0061-react-spa-and-supported-convex-bindings.md).

Move the frontend to React 19 at the user's request, preserving the Vite CSR,
Convex backend, and static hosting contracts. This supersedes ADR 0058's choice
of Solid as the target frontend framework, not its deployment or routing behavior.
Migrate in reviewable slices rather than replacing all tested behavior at once.

During the transition, native React components live under `src/react/`, with an
explicit React JSX pragma for TypeScript and mutually exclusive React/Solid
compiler filters in Vite and Vitest. React hooks linting applies there instead of
Solid rules. The first migrated component is the shared Share action. Existing
Solid consumers use a small `createReactIsland` leaf boundary that forwards
tracked plain props and callbacks, preserves the React root across prop updates,
and unmounts it when its Solid owner is disposed. No context or renderer-owned
children cross that boundary. This temporarily costs a second UI runtime and one
React root per Share action; it is a migration tool, not the final architecture.

The shell, router/history, auth, drafts, subscriptions, and other views remain
Solid until migrated explicitly. Preserve their behavior tests, especially
contextual return, discovery restoration, media cookies, and authorization.
Remove the boundary and Solid tooling/dependencies when all consumers are React;
do not emulate Solid signals inside React as the permanent state model.
Execution and remaining scope are tracked in GitHub issue #242.
