# Retire native Android in favor of the web/PWA

After the approved public-operation cutover, production browser registration and
user-reported phone share handoff passed (#275). The owner explicitly chose to
retire the native Android app (#291), rather than keep two client implementations
and an APK signing/release pipeline while improving PWA UX separately (#294).
The supported client is the web SPA, including the Android/Chromium PWA. This
supersedes ADRs 0062–0064, the native-tooling portions of ADR 0071, and the native
adapter portions of ADR 0072; web/backend test-seam rules remain unchanged.

Remove native source, build/export/signing scripts, tests, dependencies and native
OAuth callback opt-in; retain shared rules still consumed by web and preserve
backend data, auth, legacy unfurls and Worker media authorization. Native callback
rejection takes effect only on a separately approved backend deployment.

Existing APKs/installations are unsupported, not remotely uninstalled or revoked.
Do not delete release artifacts or credentials as part of source removal. Local
native drafts do not migrate automatically into browser storage; preserve needed
originals before uninstalling. See [operator guidance](../android-retirement.md).
Handoff success is not full production device/media or publication certification;
the decision intentionally retires the fallback without claiming that evidence.
