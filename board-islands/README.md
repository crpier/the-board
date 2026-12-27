# Shared browser islands

Settings and autocomplete render with [Anomaly blood-web](https://github.com/anomalyco/blood-web).
Both use `islands.wasm`, separate from `board.wasm` because Anomaly requires
zero imports and the Board dispatcher uses a synchronous reply callback.
Anomaly's `web` is distinct from the local `blood_web` platform.

## Build and verify

1. Use [the root toolchain](../README.md#run-with-synthetic-data). The first
   build uses `gh api` to fetch a pinned public source archive, GNU tar to
   select the kernel, minified host and MIT license, and `sha256sum` to verify
   those files. Subsequent builds recheck the ignored `.wrangler/web` cache.
   When upgrading, review the source, pin and checksum in `build.sh` together
   and move the old cache aside before rebuilding.
2. From the root run `pnpm build`, or `sh board-islands/build.sh` to rebuild
   just the islands. From `board-islands/` run `blood test`, `blood check`
   and `blood lint settings.blood suggestions.blood island.blood`. The workspace includes upstream
   tests. `pnpm validate:merge` also checks the assets in a local Worker and
   exercises the form in Chromium with a synthetic failed save and retry.
3. For manual checks use `pnpm dev` and `/login?return=/settings`. Submit
   spaces, correct the value, save with Enter and confirm the new profile
   name and restored focus. Verify ordinary feed visits do not request the
   islands module or the framework host.

## Ownership

`board-blood/web/islands.mjs` shares the download and compiled code, not
mutable memory. `bw_open_entry` selects `settings` or `suggestions` per
mount. Each instance has its own `IslandHost` and closes independently.
Ordinary feed visits defer both framework assets until a nonempty suggestion
list is needed. A superseded search cannot cancel the shared download.

`suggestions.blood` renders option labels, titles and hints as text and
attributes. The Board dispatcher still plans lookups, insertion and keyboard
actions. `board-blood/web/suggestions.mjs` checks cancellation after mounting,
resets selection before updating options and leaves DOM reconciliation to
the island. Dismissing clears rows; leaving the page releases the instance.

`settings.blood` draws the form and decides hint, error and preview visibility.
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
code only. Ship `islands.wasm`, `blood-dom.mjs` and `blood-web-license.txt`
with the matching browser assets. There is no separate deployment.
