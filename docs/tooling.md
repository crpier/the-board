# Development tooling

See [setup](../README.md) for tool versions and the verification sequence.
`pnpm build` builds the four Wasm targets and static assets. `pnpm build:codec`
builds the native executable. `pnpm preview` serves the current build without
rebuilding. `pnpm test:lint` verifies the lint rules on synthetic snippets.
Vite+ supplies formatting and linting, not the web application runtime.

## Verification

Installation does not configure Git hooks. Run `pnpm format:check` and
`pnpm lint` before committing. Run `pnpm validate:merge` before merging to
include the builds, tests and Chromium checks.

## Strict lint policy

Oxlint's correctness category is enabled at error severity, alongside the existing
explicit JavaScript/TypeScript rules. Floating promises, misused promises, and
awaiting non-thenable values are explicit errors. Unused variables are errors too; intentionally unused underscore-prefixed values
retain their exemptions. Browser proof scripts get browser globals and Node
scripts get Node globals. Compiler-covered checks remain disabled for TypeScript.

Do not enable entire suspicious/style/pedantic categories just to maximize rule
count: they include policies unrelated to correctness, such as classic JSX React
imports and underscore naming restrictions. The goal is actionable checks, not
maximum noise or a competing formatter.

All 18 generic rules from [anti-slop](https://github.com/dmmulroy/anti-slop) and
native `oxc/no-accumulating-spread` are errors, with no test-file exemptions.
This includes the bans on module mocks, chained assertions, broad input/return
contracts, ad hoc runtime `typeof` validation, conditional empty-object spreads,
and array filter/map chains; assertions require specific safety explanations.
The readable-spacing rule complements Oxfmt by inserting blank lines.

The plugin is vendored at `tools/oxlint/anti-slop/`, with its exact source revision,
licenses, and update policy in `UPSTREAM.md`. `@oxlint/plugins` is pinned to the
Oxlint version bundled by Vite+ and must move with it. The checked local adapter
at `tools/oxlint/index.ts` additionally recognizes `vi` imported from
`vite-plus/test`, including aliases and computed mock calls; upstream only knows
the original framework entry points. Policy smoke tests cover that compatibility
case and unrelated local methods so a re-export cannot silently bypass the ban.
The vendor snapshot itself is never patched. Effect rules remain opt-in:
this app does not directly depend on Effect. Generated files, installed agent
assets, and the pristine vendored snapshot are excluded from application
lint/format ownership; application and test source are not broadly exempted.

Enabling a rule is not proof that its migration is complete. Diagnostics remain
blocking until the code genuinely meets the policy; do not suppress them or
launder types to make the gate pass. In particular, removing a module mock is a
dependency-seam design change, and dropping an `await` on a synchronous test event
can change microtask timing. Review semantic fixes separately from whitespace.
