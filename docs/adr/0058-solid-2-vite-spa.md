# Solid 2 with a plain Vite SPA

Status: superseded by [ADR 0061](0061-react-spa-and-supported-convex-bindings.md).

The app already rendered entirely in the browser, but ADR 0002 retained
SolidStart for routing, startup, and builds. Remove SolidStart and Vinxi together
with the migration to Solid 2. Vite owns `index.html` and the client build;
`src/router.ts` declares lazy, flat route definitions. Convex remains the backend.
This supersedes ADR 0002's decision to retain SolidStart, not its CSR decision.

Solid 2 is currently a release candidate. Pin `solid-js` and `@solidjs/web` to
`2.0.0-rc.8` and pin the compatible prerelease router, metadata, compiler plugin,
and testing library. The user explicitly chose this over staying on stable
Solid 1 or upgrading SolidStart alone. Review these packages together when
upgrading; do not treat a passing bundle build as reactive compatibility proof.

Solid 2 batches writes automatically. Effects separate tracked dependencies from
imperative work and return subscription cleanup. Auth callbacks use an immediate
token value alongside the UI signal so refresh and sign-out never return a
previous batch's token. Native anchors carry JSON-encoded history state. Lucide's
framework-neutral icon nodes use a small local renderer because `lucide-solid`
still requires Solid 1.

Keep `.output/public` as Vite's output directory. The existing authorizing media
Worker and Static Assets SPA fallback remain unchanged. There is no frontend
server bundle, SSR, or server-status component; unknown client routes display a
not-found view within the static shell. Existing `/admin` and `/admin/users`
routes remain siblings, not nested layouts.
