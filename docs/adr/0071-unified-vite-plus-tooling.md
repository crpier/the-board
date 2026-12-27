# Unified Vite+ tooling, including typechecking

> Native-tooling portions are superseded by [ADR 0073](0073-retire-native-android.md).
> Vite+ remains the web/backend/Worker toolchain; Expo/Metro/Jest are removed.

Use Vite+ for builds, Vitest, Oxlint, Oxfmt, and TypeScript Go checking rather
than keeping ESLint/Prettier or a standalone `tsc` fallback alongside it. The
migration replaces all explicit compiler checks immediately while preserving
separate web, Expo, Convex, and Worker environments; Expo/Metro and mobile Jest
remain platform-specific. Compatibility-focused lint/format settings establish a
reviewable baseline before deliberate formatting changes and full generic
anti-slop enforcement, so tool migration and coding-policy changes do not obscure
one another. Convex schema validation remains mandatory, with its duplicate
TypeScript compiler pass disabled in scripted codegen/deployment commands.
