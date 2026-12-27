# Real application runtimes with typed test seams

> Native-adapter portions are historical after [ADR 0073](0073-retire-native-android.md).
> The real-runtime/typed-seam requirements still apply to web/backend tests.

Keep application modules, application hooks, and rendering real in tests; use
real memory routers on web and replace external operations through typed
providers/arguments and faithful protocol or platform adapters instead of
module-mocking APIs. This costs more fixture setup
than substituting exports, but exercises actual subscription, navigation, auth,
and resource-cleanup behavior, and prevents tests from passing against an
invented application interface. Web auth fixtures use the same state interface
as the official provider bridge; the in-memory Convex transport dispatches typed
generated function references and fails on unregistered operations. Do not replace
module mocks with mutable global service locators or permissive render stubs;
Jest/Expo and browser platform fakes remain platform-owned and explicitly scoped.
Native framework hooks are bound once at the production composition root and
replaced only through a stable per-render runtime adapter, never by changing hook
implementations in a mounted tree. Offline native fixtures must not construct a
real transport or fall back to production operations.
