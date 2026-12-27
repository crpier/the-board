# Display name island

The settings form is a client-rendered [Anomaly blood-web](https://github.com/anomalyco/blood-web)
island. The surrounding page, navigation and account writer still use the Board
runtime. Anomaly's `web` is distinct from the local `blood_web` platform.
The island has its own zero-import module because the main browser module
imports a synchronous reply callback that `mountWasm` cannot accept.

## Build and verify

1. Use [the root toolchain](../README.md#run-with-synthetic-data). The first
   build uses `gh api` to fetch a pinned public source archive, GNU tar to
   select the kernel, minified host and MIT license, and `sha256sum` to verify
   those files. Subsequent builds recheck the ignored `.wrangler/web` cache.
   When upgrading, review the source, pin and checksum in `build.sh` together
   and move the old cache aside before rebuilding.
2. From the root run `pnpm build`, or `sh board-settings/build.sh` to rebuild
   just the island. From `board-settings/` run `blood test`, `blood check`
   and `blood lint main.blood island.blood`. The workspace includes upstream
   tests. `pnpm validate:merge` also checks the assets in a local Worker and
   exercises the form in Chromium with a synthetic failed save and retry.
3. For manual checks use `pnpm dev` and `/login?return=/settings`. Submit
   spaces, correct the value, save with Enter and confirm the new profile
   name and restored focus. Verify ordinary feed visits do not request the
   settings module or the framework host.

## Ownership

`main.blood` draws the form and decides hint, error and preview visibility.
`island.blood` exposes mount, notify, flush and close through the upstream
binary DOM protocol. The browser owns the editable value, selection and
composition; only the initial saved name and native measurements cross the
boundary. The framework's normal input payload lacks these measurements and
it doesn't delegate `invalid`. `web/account.mjs` in the browser package
therefore attaches listeners to each new field and uses `HOST_CUSTOM` with
request ID 0 (edit) or 1 (rejection). The existing writer owns pending state,
server errors, multipart submission and focus recovery.

Prepare off-document after the settings response, discard stale mounts,
and close the previous instance when replaced or detached. Cache compiled
code only. Ship `settings.wasm`, `blood-dom.mjs` and `blood-web-license.txt`
with the matching browser assets. There is no separate deployment.
