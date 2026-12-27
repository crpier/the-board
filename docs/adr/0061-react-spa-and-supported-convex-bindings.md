# React SPA with supported Convex bindings

Complete the move to React 19 with React Router and Vite, at the user's request.
All views, drafts, and subscriptions use React hooks/context; remove Solid and
the temporary leaf interoperability boundary from ADR 0060. This supersedes
ADR 0058's framework choice and ADR 0003's custom auth client, while retaining
client-only rendering, lazy sibling routes, Convex ownership, and the existing
Cloudflare Worker / `.output/public` hosting contract. ADR 0047's discovery
stream boundary remains, implemented as a React hook rather than Solid state.

Use `ConvexReactClient` and the supported `@convex-dev/auth/react` provider for
OAuth exchange, session storage, refresh, and cross-tab synchronization. Keep a
small application facade for Google sign-in, direct loading/error state, and the
existing stale-query contract; Convex still owns subscription/cache machinery.
Changing query arguments marks retained results stale synchronously, while meme
detail requests clear old data entirely. Discovery streams reset by identity and
reject late pagination completions, including a query changing away and back.

Migrate old unnamespaced auth storage keys once into Auth's deployment namespace,
without replacing an existing namespaced session or mixing refresh tokens. Mirror
`useAuthToken` into the unchanged `/media` cookie before media consumers mount,
on token changes and refresh, and on sign-out. OAuth URL cleanup goes through
React Router and preserves contextual history state. This is client integration
only: backend identity, permissions, and media authorization do not change.

React Router owns internal links and history. Route-owned effects release
subscriptions/listeners; app-owned draft providers persist through route detours.
Discovery restoration remembers bounded per-entry positions (ADR 0059), never
post content, and reloads currently authorized pages before restoring. Global
preferences and the undo toast use `useSyncExternalStore`; unpublished files and
creator geometry remain in memory. Tests exercise native React DOM behavior and
the official Convex/Auth contexts rather than a Solid compatibility layer.
