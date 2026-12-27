# blood_web

A local Blood 0.0.23 package plus small ES modules. No application dependency,
DOM singleton, HTTP server or Cloudflare SDK is required. The application owns
policy and plan transitions. The host supplies only the named capabilities
that a particular mount or request may use.

## Try it in isolation

Run `sh scripts/verify-web/check.sh` from the repository root with the Blood
Wasm toolchain and Node 26 available. It copies this directory and the
[weather fixture](../../scripts/verify-web/main.blood) into a temporary
workspace, builds a release Wasm module and runs a [host](../../scripts/verify-web/weather.mjs)
with an EventTarget, a synthetic JSON endpoint and a SQLite-backed D1 test
double. No network or cloud account is used by the fixture.

For another app, copy this directory into its workspace as `platform`, list
`"platform"` in `workspace.blood` and add `Dep { name: "blood_web" }` to the
consumer's `deps`. Use the fixture's [package](../../scripts/verify-web/package.blood)
as the entry-point example. Serve only the `.mjs` files needed by the browser.
Keep `cloudflare.mjs` with the Worker. This package is not published.

## Host API

1. `runtime.mjs`: `instantiate(module, imports?)` returns `call`, `exports`
   and `withBytes`. `call("operation", ...scalars)` sends a JSON array of
   strings and returns text. `call.plan(...)` also parses the reply as JSON.
   Encode records explicitly. Inputs are limited to 2 MiB and replies to
   16 MiB. The exported `web_dispatch` must call `env.web_reply` once with a
   nonempty UTF-8 slice. Calls are synchronous and cannot nest on an instance.
   An optional imports factory receives `read(ptr, length)` and returns extra
   `env` functions. Decode borrowed bytes during the callback; never retain
   pointers. `withBytes(bytes, use)` lends a buffer to a synchronous export.
   Create an instance per request or independent editor, not per user globally.
2. `dom.mjs`: use closed unit enums for node and action names in
   `blood_web.Control<Node>` and `blood_web.Subscription<Node, Action>`.
   `applyControls(nodes, changes)` sets only requested properties, never HTML.
   `subscribe(nodes, events, actions)` binds native events, including capture,
   and returns a disposer. Call it when the mount ends. Each registration looks
   up own keys in host-provided maps, never arbitrary selectors or globals.
3. `effects.mjs`: `readScope().start()` aborts the previous read and returns
   a signal. Pass it to `getJson(endpoints, plan, signal)` with a
   `blood_web.GetJson` (symbolic endpoint, string query map, timeout in ms).
   Bind only trusted fixed paths without query strings or fragments. Redirects
   are rejected. `runEffects(plan, handlers, advance, signal)` invokes a named
   handler immediately, awaits its result, then asks `advance` for the next
   plan using `ok` or `error`. An empty effect ends the sequence. Cancellation
   drops late results; handlers must still guard their own side effects.
4. `cloudflare.mjs`: `bindD1(db, template, values)` returns a prepared and
   bound statement. Use `blood_web.d1_template` only with static SQL. It
   reserves `:[A-Za-z0-9_]+` everywhere, including literals and comments.
   Do not mix in positional placeholders or interpolate request text. Supply
   explicit nulls for nullable parameters. `r2Response(object, decide)` accepts
   an already authorized object. Return a response init with `body: true` to
   transfer its stream, or `body: false` to cancel. A failed decision or
   response construction also releases the stream.
