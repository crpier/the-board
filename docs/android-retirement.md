# Native Android retirement (#291)

The supported client is the web app, including its Android/Chromium PWA. The native
Android application has no maintained build, test, export or signed-release
pipeline. See [ADR 0073](adr/0073-retire-native-android.md) and
[the PWA sharing guide](pwa-sharing.md). PWA UX feedback is separate in #294.

## Existing installations and APKs

Previously distributed development/production APKs are unsupported. Removing
source does not uninstall apps, erase local drafts, invalidate already-issued
sessions or make previously shared binaries disappear. No replacement APK will be
built. Use the web app or install its PWA from a supporting Android browser.

Before uninstalling, preserve any original media and authored draft metadata you
need using the original files/manual copies. There is no native-cache export or
automatic migration into browser IndexedDB. A native sign-out can clear a draft;
uninstallation/site-data clearing can also destroy local bytes. App sign-out is
not the same as signing the system browser out of Google. Stop using the native
app once needed material is preserved; do not rely on it as a supported fallback.

Existing release artifacts, private signing backups and remote credentials are
retained, not revoked or deleted. The ignored local native workspace (including
configuration and generated artifacts) was preserved privately outside the
checkout before source removal. Do not attach those files to issues or PRs or
reintroduce a native workspace to build them. Any future artifact deletion,
credential revocation or session invalidation needs separate approval and scope.
