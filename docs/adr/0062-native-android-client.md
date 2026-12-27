# Native Android client alongside the web app

> Superseded by [ADR 0073](0073-retire-native-android.md). Native source and tooling
> are retired; the original decision below is historical, not setup guidance.

> Voting and vote-based ranking are retired by [ADR 0065](0065-retire-voting.md).
> The remaining decisions below retain their original scope.

The Board adds an Expo / React Native Android client in `apps/mobile` within the
pnpm workspace, rather than wrapping the web SPA or creating a separate backend
(issue #244). Native screens own their presentation and navigation; the generated
Convex API and inferred view-model types remain shared, so authorization,
discovery ordering and Exact-media grouping have one backend source of truth.

The first slice is a development-only guest preview, explicitly narrower than
web feature parity. It uses no auth provider or cookie bridge and never falls
back to production configuration. Native sign-in and protected media access need
a separate design before authenticated/production use; browser cookies and
Cloudflare Access must not be assumed to carry across native clients. The web
app remains at the repository root to avoid an unrelated migration.

Platform-independent presentation rules are shared through a source-only pnpm
workspace package (`packages/shared`), initially relative time and canonical
share URLs. Both apps consume it directly; platform adapters retain browser
clipboard versus native share-sheet behavior. This shares rules without forcing
native views into the existing DOM/Tailwind component tree.

ADR 0063 extends the initial guest-only boundary with development-only native
Google sign-in and incoming shared-media publishing. Production access remains
a separate, unimplemented integration.
