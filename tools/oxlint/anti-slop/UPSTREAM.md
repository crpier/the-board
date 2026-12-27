# Vendored anti-slop provenance

- Source: https://github.com/dmmulroy/anti-slop
- Revision: `13909c9e07590f5a85d93c62712259fe14a883f7`
- Copied from: `skills/install-anti-slop/assets/anti-slop/` in that revision.
- Installed at: `tools/oxlint/anti-slop/`.
- License: upstream root `LICENSE` copied alongside this file. Preserve the nested
  `vendor/eslint-stylistic/LICENSE` and `UPSTREAM.md` as well.
- Runtime: Vite+ 1.5.0's Oxlint 1.91.0, with `@oxlint/plugins` pinned to 1.91.0.
- Local rule-source changes: none. This file and the root license are additions.
- Policy: all 18 generic rules and native `oxc/no-accumulating-spread` are errors.
  The bundled Effect plugin is not registered because this app has no direct
  Effect dependency.

These files are owned vendored source, not an automatically updated package.
Preserve local customizations and compare against this exact revision when
reviewing future upstream updates. Do not format or lint the upstream snapshot as
application code; both root Vite+ configurations explicitly exclude this directory.
