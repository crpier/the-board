# blood_web

A local Blood 0.0.25 package plus small ES modules. No application dependency,
DOM singleton, HTTP server or Cloudflare SDK is required. The application owns
policy and plan transitions. The host supplies only the named capabilities
that a particular mount or request may use.

## Try it in isolation

Run `sh scripts/verify-web/check.sh` from the repository root with the Blood
Wasm toolchain and Node 26 available. It copies this directory and the
[weather fixture](../../scripts/verify-web/main.blood) into a temporary
workspace, builds a release Wasm module and runs a [host](../../scripts/verify-web/weather.mjs)
with an EventTarget, a synthetic JSON endpoint and a SQLite-backed D1 test
double. A second check submits a native city form to a synthetic endpoint.
No network or cloud account is used by the fixture.

For another app, copy this directory into its workspace as `platform`, list
`"platform"` in `workspace.blood` and add `Dep { name: "blood_web" }` to the
consumer's `deps`. Use the fixture's [package](../../scripts/verify-web/package.blood)
as the entry-point example. Serve only the `.mjs` files needed by the browser.
Keep `cloudflare.mjs` with the Worker. This package is not published.

## Host API

1. `runtime.mjs`: `instantiate(module, imports?)` returns `call`, `exports`
   and `withBytes`. `call("operation", ...scalars)` sends a JSON array of
   strings and returns text. `call.plan(...)` also parses the reply as JSON.
   Encode records explicitly. Scalar argument arrays are limited to 2 MiB.
   `call.page(json)` sends a serialized page object directly (up to 6 MiB)
   to `web_dispatch` unless the module exports `web_snapshot`. The default
   `web_dispatch` must call `env.web_reply` once with a nonempty UTF-8 slice
   of at most 16 MiB. An optional `web_snapshot` receives the entire record
   as one Wasm32 slice subject to available memory and may reply with several
   such UTF-8 slices; the host joins them in order. Calls are synchronous and cannot nest on an instance.
   An optional imports factory receives `read(ptr, length)` and returns extra
   `env` functions. Decode borrowed bytes during the callback; never retain
   pointers. `withBytes(bytes, use)` lends a buffer to a synchronous export.
   Create an instance per request or independent editor, not per user globally.
2. `dom.mjs`: use closed unit enums for node and action names in
   `blood_web.Control<Node>` and `blood_web.Subscription<Node, Action>`.
   `applyControls(nodes, changes)` sets only requested properties, never HTML.
   `subscribe(nodes, events, actions)` binds native events, including capture,
   and returns a disposer. Pass a fourth argument to tie it to a parent AbortSignal.
   `listen` takes a single `(action, event)` callback instead of a handler map.
   Listeners can stop propagation, prevent defaults, fire once or stay passive;
   a passive listener cannot prevent defaults. Each registration looks
   up own keys in host-provided maps, never arbitrary selectors or globals.
   Control patches can update editable values, ARIA state and focus without
   reassigning an unchanged value. `ariaInvalid: false` clears the attribute;
   `tabIndex` sets an explicit attribute even at −1. Omitted values leave
   properties intact; false, zero and empty strings are updates. Custom
   validity and blur precede focus, which prevents scrolling by default.
3. `effects.mjs`: `readScope().start()` aborts the previous read and returns
   a signal. Pass it to `getJson(endpoints, plan, signal)` with a
   `blood_web.GetJson` (symbolic endpoint, string query map, timeout in ms).
   Bind only trusted fixed paths without query strings or fragments. Redirects
   are rejected. `runEffects(plan, handlers, advance, signal)` invokes a named
   handler immediately, awaits its result, then asks `advance` for the next
   plan using `ok` or `error`. An empty string or null effect ends the sequence. Cancellation
   drops late results; handlers must still guard their own side effects.
4. `cloudflare.mjs`: `bindD1(db, template, values)` returns a prepared and
   bound statement. Use `blood_web.d1_template` only with static SQL. It
   reserves `:[A-Za-z0-9_]+` everywhere, including literals and comments.
   Do not mix in positional placeholders or interpolate request text. Supply
   explicit nulls for nullable parameters. `r2Response(object, decide)` accepts
   an already authorized object. Return a response init with `body: true` to
   transfer its stream, or `body: false` to cancel. A failed decision or
   response construction also releases the stream.

## Forms and editable lists

1. `textField(input, event)` from `dom.mjs` captures a `blood_web.TextField`
   for `mount`, `edit` or `reject`. Pass `JSON.stringify(snapshot)` to the
   dispatcher. It includes validity, whether the value changed, whether an
   error was already reported through `aria-invalid`, horizontal clipping
   and UTF-16 counts, but neither current nor default text. Use
   `field.show_error()` for deferred validation: show errors on rejection,
   keep them during invalid edits, and clear them on correction. Render the
   returned state into `aria-invalid` before taking the next snapshot.
2. `listboxKeys(input, list, { decide, close, onSelect, refresh })` from `keyboard.mjs`
   owns one active option among the direct children of `list`. Give each
   option a unique ID and a click handler. Bind once per input. The controller tracks `composing`, closes on IME start
   and calls `refresh` only if still focused at IME end. Forward `keydown(event)`
   to the returned controller. Its synchronous `decide` callback passes a
   `ListboxKey` snapshot to Blood and returns the decoded `ListboxAction`
   from `blood_web.listbox_key`, optionally refining `Dismiss` to `Blur`.
   Reset the controller **before** replacing options. Modified keys and IME
   composition keep native behavior; Tab and Enter require an active option.
3. `postForm(endpoints, plan, formData, options)` from `effects.mjs` applies
   `blood_web.PostForm.fields` with `FormData.set` and sends once. These
   scalar keys replace matching parts; keep file and repeated keys separate.
   The plan chooses a symbolic endpoint, `.json` or `.text` success decoding,
   and a timeout in ms (zero leaves timing to the caller). The result is
   `{ response, value }`; non-success bodies remain unread. Network errors,
   cancellation, timeouts and decoding errors reject without retrying.
   Pass `signal` to cancel. A `progress(percent)` callback selects XHR,
   which cannot block redirects; bind only trusted nonredirecting endpoints.
   Otherwise the host uses fetch with redirects disabled. The optional `send`
   override is for a fetch-compatible transport, not XHR. A canceled write
   may already have reached the server.

## Mounted components

1. `effects.mjs`: `bindCommands(handlers)` accepts a unit variant string or
   `{Variant: fields}` with an optional request ID. Only named own handlers are callable.
   Bind `Get` with `jsonReader(endpoints, scope, { current, select, reply })`.
   Start the read scope before dispatch and abort on replacement or disposal.
   A current success replies with `select(value)` and the original ID, a
   failed read with `null` and the ID. Retired reads do not reply. `send`
   can supply a synthetic transport. See the [weather example](../../scripts/verify-web/weather.mjs).
2. `dom.mjs`: `bindField(input, {signal, update}, {preview, mirror, output})`
   sends native edit and invalid snapshots to `update` synchronously until
   aborted. Optional `preview` and `mirror` keep clipped text local; `output`
   hides on edit. `caretSnapshot` splits at the native UTF-16 position and
   checks that position and value again before delivery. `insertAtCaret`
   measures the inserted prefix before restoring the suffix and scroll.
   `focusTarget(node, block?)` prevents implicit scrolling and optionally
   brings the node into view. Pass references, not document selectors.
3. `modal.mjs`: `showDialog(dialog, dispose, signal?)` attaches the dialog
   and runs cleanup on close or a failed show. `modalChoice(dialog, plan,
   commit, fallback)` uses native `method="dialog"` and the plan's `accept`
   and `cancel` button values. The `ready` and `writing` phases supply
   bindings, controls and Enter guards. Only a positive submit starts the
   write. Block cancellation and resubmission while writing. `fallback`
   resolves a live target if native focus restoration lands on the body.
