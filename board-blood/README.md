# Blood browser and Worker

This package contains the web client, Worker and offline converter.
The checked-in Worker configuration is local only. [Private staging](#private-staging)
uses separate synthetic data and has no public route.

## Run locally

Use Blood 0.0.25, Clang and `wasm-ld` 23, Node 26 and pnpm. Set
`BLOOD_WASM_LD` if the matching linker is outside `PATH`. Build the native
[codec](../board-codec/README.md) before the media test. With the codec prerequisites and root dependencies
installed, `pnpm test:blood` from the repository root runs the compiler checks,
builds the codec and all seven Wasm targets, then runs the Node suite and
local Wrangler rehearsal. The Chromium suite below is separate.

The [blood_web package](platform/README.md) provides the shared Wasm host,
typed controls, subscriptions, request plans and Cloudflare adapters. The test
suite also compiles a separate app without the Board package. Browser builds
serve the runtime, DOM, keyboard, modal and effects modules under `/platform/`; include nested
files when verifying the release. The Cloudflare adapter stays server-side.

The [settings and search islands](islands/README.md) use Anomaly's `web`
package alongside the Board's local `blood_web` bindings. The same workspace
builds all seven targets. Its menu and confirmations use `web.View` static
HTML in the main browser module, not a second runtime download. `sh build.sh`
verifies the framework automatically. For direct compiler commands, prepare
it first. If the compiler is missing, run
`blood toolchain install 0.0.25`. Run `blood --version` in this directory
to check the active compiler. Blood 0.0.25 keeps the compiler store in the
user cache; warnings about ignoring an older local `.blood/` store are
expected. Run these commands from `board-blood/`:

```sh
sh islands/prepare.sh
blood check
blood test
blood lint
sh build.sh
node --test verify*.mjs
node smoke-worker.mjs
node preview.mjs
```

Rebuild after editing Blood or browser files. The release uses `--opt z`
to reduce the browser Wasm download. The build copies bundled fonts
from the installed root dependencies. The feed uses the bundled Inter weights, single-row sticky navigation,
relative timestamps (hover for the local date), a 500px column at 640–767px, 560px above that
and full-width mobile media below 640px. The browser suite checks the
signed-in header and media widths across that breakpoint.

The shell preloads `opening.mjs` and browser Wasm. One variable Inter font
covers the UI weights. Native modules are minified individually so dynamic
imports and the installed share receiver keep their URLs. Upload and
Create start public editor downloads in parallel with the route read. Only a
current, authorized visit can mount the editor. A saved manual draft reopens
its disclosure; phone-share receipts stay separate from the manual form.

The preview binds only to loopback. `pnpm dev` and `pnpm preview` from the
root default to port 5000; direct `node preview.mjs` defaults to 8911.
Set `BOARD_PREVIEW_PORT` to override either default. Its login selects a synthetic admin. It uses SQLite in memory and
discards posts on exit. Never deploy the preview. The Worker has separate
Google sign-in and requires `APP_ORIGIN`, `GOOGLE_CLIENT_ID` and
`GOOGLE_CLIENT_SECRET`. No OAuth client is needed for local tests.
The OAuth test supplies synthetic token and userinfo replies, confirms a
migrated subject keeps its profile name and upload return link, and checks
session removal on logout. It never contacts Google. Blood selects the
authorization and exchange requests. Duplicate state or code parameters
and denied callbacks stop before exchange. Settings and processing links
return to their original route after login. Token and profile reads share a
15-second deadline and accept at most 64 KiB per response. Both use the
Worker runtime's manual redirect mode and reject non-2xx replies, so neither
the token request nor the profile request follows a redirect.
Blood plans registration, avatar refresh and session creation as one database
batch. The host retains the OAuth credentials and session secret.

An optional `LEGACY_SHARE_ORIGIN` selects a separate `/meme/ID` preview
for requests arriving on that exact origin. Blood renders public metadata,
a zero-delay refresh and a fallback link to the HTTPS `APP_ORIGIN`. A missing
or invalid destination returns 503. Leave this unset on the app origin.
This only handles requests that reach the Worker. Links on a provider-owned
hostname still require a handler there; no forwarding is configured here.

The media test starts the native Blood codec's Linux HTTP listener
on an ephemeral loopback port. It uses ImageMagick 7, FFmpeg and
ffprobe. It tests JPEG, WebP, PNG and MP4 conversion, six-frame motion
sampling, GIF optimization, frame timing and JPEG extraction,
simulated large-file transfer,
failure and retry, delivery verification, idempotency, exact index reuse and
staged-object reclamation. Model responses in `verify.mjs` are synthetic.
Media HEAD requests ignore Range and return the full length without a body.
Blood rejects ambiguous revision parameters and validates single byte ranges
against the returned offset and length. The preview serves suffix, bounded
and open-ended reads. Unsatisfiable ranges return 416 when storage provides
the object size. Blood chooses the response headers and whether to stream
the body. Malformed or multiple ranges fall back to a full storage read.

From the repository root, run `pnpm test:browser`. The suite uses Playwright
Core and checks hardware WebGL before running. Set `CHROMIUM` to override
`/usr/bin/chromium` and `PLAYWRIGHT_CORE` to use another module path. Optional `BOARD_CAPTURE`
points to an existing directory for screenshots and a WebM recording.
The test starts and stops its own preview. The playback resize check waits
for keyboard navigation to settle and asserts that only 100px of the player
remain visible before testing manual Play. The service-worker receipt test
does not certify Android installation or OS share delivery.

Duplicate review pages by ordered ID pair (20 comparisons and one lookahead
per read). Each matching pair appears once. A post with multiple matches
can appear in multiple rows, each with its own Back and scroll target.
The admin-only query checks both posts are ready, excludes exact copies and
disagreeing captions, and sends card previews plus a caption-match flag
without OCR, transcripts, fingerprints or object keys. Media uses normal
revision-checked URLs. Both cards retain feed controls, including confirmed
permanent removal. Suggestions alone never modify posts.

Guest reports return to the initiating feed, search, profile, alternate list
or detail URL and reopen the form on the matching card. If the post moved
beyond the first page, a link opens its detail form. Submission confirms
on the card without replacing the result list.
The report queue pages oldest first (creation time, then ID). Each report
shows the reporter’s current display name, title and media preview. Role
management shows the existing profile ID in the roster and confirmation so
same-name accounts are distinct without importing email addresses. The legacy
`/admin?tab=indexing` and current `?tab=failures` open the same queue.
Role management pages by name and ID,
with twenty visible records per page. More rows append in place, and a
refresh rebuilds the loaded pages from fresh cursors. Admins can remove
their own role only if the same SQL update finds another administrator.

## Cold homepage

On a direct visit to `/` without query parameters, `web/opening.mjs` requests
`/api/feed?id=&q=&cursor=` while the application downloads. `X-Board-View:
feed-v1` asks for the first page as both rows and static Blood markup. This
uses the same session, audience filter and D1 read as an ordinary feed request.
The response remains `private, no-store`; never cache it in the shell or
service worker. Do not mix markup and rows from different reads, including
in test fixtures. Other routes, refreshes, history traversals and pagination
use rows alone. Back and Forward avoid painting before position restoration.
Focus and visibility changes before handoff revoke the opening response;
activation then requests fresh data. Only the same viewer can recover the
interrupted search text and selection. An already focused search opens the
palette even if nothing has been typed.

The lead image gets priority. Scrolling or activating the application starts
watching other images and video metadata. Release them as they approach
within 200 px below the viewport, rather than letting several screens of
media compete with the first search or settings download. Search and ordinary
links work before activation. Unbound actions stay inert. The first client
read consumes the response once and attaches handlers to the existing nodes,
retaining the reader’s scroll, typed query and decoded picture. A rows-only
response uses normal client rendering. Ship the matching Worker and assets.

To compare cold visits, run from the root after `pnpm build`:

```sh
node scripts/browser/cold.mjs 3
node scripts/browser/cold.mjs 3 slow
node scripts/browser/cold.mjs 3 immediate
node scripts/browser/cold.mjs 3 slow immediate
```

Each sample launches a fresh hardware Chromium profile at 412 × 850 with
cache and service workers disabled. A loopback proxy gzips text and Wasm.
The default download is 1 Mbps with 150 ms latency; `slow` is 400 kbps with
400 ms latency. Compare medians in milliseconds from navigation start:
`title` approximates the first card heading paint using two animation frames,
`image` is the first synthetic post image’s Largest Contentful Paint entry,
`ready` is the mounted feed with the busy state cleared and `wasm` is the end
of the transfer. `suggestions` includes typing after both paint and activation
and waiting for a real autocomplete option. The check requires a single feed
read and a single lead image request. This is a relative lab comparison, not
a field percentile: the preview uses local SQLite, not the production edge,
R2 latency, real phones or device CPU throttling.

The default test uses small synthetic media. `immediate` uses a full page
of synthetic posts with padded 801 KiB images. It taps and types about 150 ms
after activation **without waiting for image paint**. The image timing can
therefore be absent. Suggestions must still appear within the existing deadline
and a distant image must acquire its source on scroll, not before.

## Measuring the implementation

From the repository root, `node scripts/source-mix.mjs` measures the working
copies of tracked sources under `board-blood` and `board-codec`. Compare
Blood and JavaScript by nonblank, non-comment lines **and** UTF-8 bytes.
It also reports the wider share including CSS, HTML and SQL files. These are
source measurements, not fractions of application behavior or download size.

The count includes local platform adapters, the codec and D1 transfer code.
It excludes manifests, inline Blood tests, verification, staging, preview,
offline conversion and build scripts. Inline SQL and markup count as the
language containing them. Comments and tests use line-based heuristics;
keep Blood test closing braces in column zero. The fetched framework is not
part of our source: measure its shipped `blood-dom.mjs` and the compiled
Wasm files separately when reviewing bundle impact.

## Runtime boundaries

The library exports `browser`, `canvas`, `upload`, `receive_share`, `server`,
`offline` and `still_format`.
Each Wasm package exposes its own dispatch entry point; only the browser and
server expose still-image detection. Helpers and record fields are explicitly
private. JSON field names remain part of the interface with the host.

Use `board.message(operation, input)` for one explicit JSON record and a JSON
reply. Project native handles into plain data first. Blood rejects malformed
records with `invalid`; the adapter throws rather than mistaking that sentinel
for a successful JSON `null`. Catch `InvalidMessage` when a workflow can
recover from a rejected record; do not catch unrelated `TypeError`s.
Scalar/text operations, page records and the
installed share receiver retain their separate calling conventions.

`pnpm build` runs `scripts/check-messages.mjs` against the compiled targets.
Use direct `.message("operation", input)` calls with a literal name. The check
parses JS calls and probes the matching Wasm dispatcher with `null`, without
creating requests or supplying host resources. It checks operation names,
targets and argument count, not the shape of the payload. Add real-Wasm
contract cases in `verify*.mjs` for valid records and malformed inputs.
When moving code between host modules, review the target mapping in the check.
Use `record_command` for handlers that consume a single borrowed typed record.
Handlers with special decoding, ownership or failure requirements may decode
explicitly. A rejected D1 statement is a `Rejected` reply with a reason, not
a malformed message or a SQL string.

Tab transitions use `tabTransition` in `web/runtime.mjs`. Each `app` call
carries one `TabInput` record. Only `init` accepts no state; every later event
requires the current `Application`. Invalid input is a protocol error, not
an ignored event. Keep diagnostics free of request and response data.

For page reads, `beginPageRead` in `web/runtime.mjs` sends a `PageRead.Start`
record to `page-read` and keeps the returned ticket private. The mode is
`Foreground`, `Background` or `Append`, not a combination of flags. Pass the
current tab state and actual fetch request to `receive` on every response,
including continuations. Background reads require fresh activity. The ticket
retains the original address; only the current cursor and bounded row IDs
are needed from each page for pagination. Do not send full rows or markup.
`verify-pages.mjs` exercises the adapter against the built browser Wasm.

`frontend.blood` composes static `web.View` components for the feed, post,
profile, search, settings shell, creator, upload and admin pages. Pass plain
text to `v.text` and `v.attr`; use `raw_trusted` only for complete fragments
already escaped by their renderer. Static views need no island download.

`backend.blood` builds parameterized D1
statements including visibility, ownership, report and undo rules. For app
reads, writes and jobs, Blood prepares SQL with positional placeholders,
ordered slot names and derived values together. Reserve `:name` for slots in
Board SQL templates. Each occurrence consumes one parameter. The host checks
for missing bindings and supplies values to D1, never to the SQL text. `main.blood`
provides a bounded UTF-8 call interface. The Blood workspace builds separate
entry points around the same library. Browsing uses `dist/board.wasm`.
Post HTML uses only public, ready metadata, even for signed-in requests.
The Worker skips session lookup for this shell and reads metadata alongside
the HTML asset. HEAD needs neither read. Post data and media requests still
resolve the viewer and enforce audience rules independently.
Authorized Upload and Create visits load `dist/uploads.wasm` and
`dist/canvas.wasm` respectively alongside
the route’s JavaScript adapter before showing the editor. A failed
download can be retried. The compiled module is reused within the tab;
upload queues share one instance per account and each new composition
editor receives a fresh instance. `platform/runtime.mjs` runs the Wasm constructor
once per instance and releases the input buffer even if dispatch fails.

The browser, creator, upload, server and converter targets import `env.web_reply`.
`islands.wasm` has no imports and uses the upstream
`bw_*` protocol described in the [islands guide](islands/README.md). `web_dispatch` takes a UTF-8
input slice. Scalar argument arrays are limited to 2 MiB. Worker opening,
browser mount and append use direct JSON page objects (up to 6 MiB for a
full page after escaping) rather than re-escaping a serialized row set.
The upload module also exposes a dedicated `web_snapshot` entry for the
phone inbox. Blood lends reply bytes to the host for the duration of a
synchronous call. The bridge reads at most 16 MiB per callback,
refreshes its memory view on each callback and retains no Wasm pointers.
An empty reply is an unknown operation, not a successful empty string.
`verify.mjs` checks the exact import set on the compiled modules. Rebuild and
package the JavaScript bridge and Wasm targets together; do not mix versions
across a release. Test a previously installed share receiver after an update.

The current phone receiver uses `uploads.wasm`, with no Canvas imports.
Keep `creator.wasm` at the old URL for previously installed service workers.
This seventh target is a zero-import adapter for the original `board_dispatch`
caller-owned buffer. It delegates only `share-policy`, `receive` and
`share-failure` to the same Blood logic. `verify-receiver.mjs` exercises the
old binary interface. This supports incoming shares, not old open editor tabs.
Blood limits the multipart stream to 101 MiB including framing, then
checks the 100 MiB file total. If the device receiver misses `/share-target`,
the server responds with 503 and recovery instructions before reading the
body or looking up a session.
`server/worker.wasm` contains the server
dispatcher and SQL and stays outside the public asset directory.
Preview and production share the `entry` request record (method, path,
origin match and cookie presence). Credentials stay in the native host.
Blood routes authentication, requires same-origin POSTs for Worker writes,
checks crop uploads for a still PNG container and selects write errors,
resource lookups, version checks, HTTP range response metadata,
sign-in return paths, cookie attributes and registration defaults. Logout
expires the session and both pending sign-in cookies. On confirmation, the
browser clears editors and reloads the home entry as a guest.
`storage_response.blood` validates R2 range metadata. `worker_plans.blood`
groups search previews by creator, and builds revision-guarded
comparison writes. An inconsistent storage range stops delivery before any body is sent. JavaScript handles DOM events, canvas,
fetching, Worker request parsing, input
size checks, OAuth, Web Crypto, cookie sessions, D1 and R2 calls. A server request
gets a fresh Wasm instance; browser code has no access to the bindings.

On the client, `mutation.blood` chooses the expected account, target ID,
receipt format and queued-transfer deadline. It also binds operation names to fixed
paths, including sign-out, which the Worker handles separately. Ordinary form
writes are a subset of this map; editor and queue capabilities are not
ordinary form actions. The browser
sends native FormData without copying file contents through Wasm. Only
progress-reporting uploads use XMLHttpRequest. The transport never resends
an unconfirmed write; receipt recovery belongs to the calling workflow.

`requests.blood` bounds declared request sizes, selects the accepted form
fields and checks the expected viewer, submission IDs, tags and content
before writes. Repeated fields and multiple file parts are rejected.
`http_plan.blood` compiles read batches before D1 execution. The HTTP host
executes named operations and returns `{next, result}` to `http-event`.
The continuation accepts only the expected `HttpResult` variant. A D1 row
stays encoded as `rowJson` until its owning step selects a decoder; a D1
write returns a numeric change count. Multipart text travels as ordered
key/value records so duplicate fields remain detectable. Files, streams
and storage handles stay in the Worker. R2 delivery takes `{read, object}`;
missing objects remain distinct from malformed range metadata (404 vs 502).
Job commands carry named lease, count and continuation fields. Do not nest
large raw model responses, inline bytes or signed upload queries in them.
Blood supplies the next operation, SQL bindings and failure response. `write_flow.blood`
and `transactions.blood` order inspection, receipt lookup, quota reservation,
storage, commit and conflict recovery. A write continuation is private to one
Worker invocation. Never accept it from a request. D1 remains authoritative;
only confirmed success can wake optimization. A retransmission can
reuse a receipt only for matching bytes and a retained post or template.
Receipt-only resumption checks the same viewer and submission before
loading a staged object. Only fresh, unreferenced uploads can be deleted
immediately after a lost write race.
The Worker measures multipart text before copying it into Wasm. Blood
accepts up to 64 text fields and 65,536 UTF-16 code units within the request
byte limit. Uploads require exactly one file under `file`; other writes
accept no files. A quota refusal uses the same rounded-up seconds in the
message and `Retry-After`, with a one-second minimum.
Blood plans read batches, write targets, quota and receipt lookups, upload
limits, canonical CSV tags, search parsing, suggestions,
audience-specific exact-media representatives, edit conflicts, rate limits,
crop and layer geometry, still-image container checks, visual comparisons,
maintenance ordering, job leases and model input selection. `application.blood`
owns the tab's visit and read counters, viewer, page depth, write locks and
refresh lifecycle. The browser passes its last snapshot with each event;
late completions from a previous visit are ignored. Missing pages retain
the identity used to compare cached editors against the next viewer.
Upload and creator transfers bind to the account that started them.

### Browser resource lifetimes

A visit, a page read and a mounted view can end at different times:

- `history.blood` decides when a visit ends. `journey` in `web/client.mjs`
  cancels visit work, including pending transitions. Account-owned drafts
  and transfers are not view resources.
- `reading` cancels superseded reads. An unchanged background response leaves
  the mounted view running.
- `readingRestoration` in `web/navigation.mjs` spans the outgoing and incoming
  views. It captures the final stand-in position, replays pages under Blood’s
  `mount-replay` decisions, then aligns after card binding. User interruption
  skips alignment but still binds controls. Superseded work must not clear a
  newer replay’s marker or move focus.
- `pageView` in `web/runtime.mjs` owns a single rendering’s card stream,
  comparison snapshot and appended rows. Use its signal for clipboard work
  and `onRelease` for suggestion cleanup and polling. Replacement retires
  these resources even on the same visit. Recovery gets a fresh view. An
  inline edit invalidates the comparison without tearing down the controls.

### Where browser decisions live

1. `history.blood`, `return_trail.blood` and `discovery.blood` decide which
   visits to intercept, which return links to trust, and where a step lands.
   `page_read.blood` reconciles responses, while `page_mount.blood` chooses
   the editor, publication handoff and report target. `visits.blood` renders recovery with the reconciled identity.
   `reading.blood` bounds replay and corrects late layout shifts. The browser owns actual history entries.
2. `browse_bindings.blood` connects native events to `card_events.blood`,
   which tracks selection, shortcut chords and swipe state. `shortcuts.blood`
   resolves key events before selection or permission checks. Change a post
   binding in `post_key` once: dispatch, both help views and the controls’
   accessibility labels derive their keys from that definition.
   Card events carry `{state, event, y}` and video events carry
   `{sample, savedVolume, sessionAudio}`. Both return ordered effects.
   `motion.blood`, `presentation.blood` and `card_travel.blood` project layout
   samples into animations. `autoplay.blood` tracks the active player and
   rejected play attempts. `video_transport.blood` and `player_range.blood`
   distinguish provisional touches from seek and volume commits. Clipboard
   effects in `clipboard.blood` start during the user's gesture.
3. `submit.blood` and `mutation.blood` separate native navigation, editors,
   pagination and confirmed writes. Native submissions have a visit-scoped
   error handler. Only the native adapter consumes a
   submit event; jobs use the live button and its original form.
   `completion.blood` checks receipts and
   selects navigation and feedback. `account_flow.blood` controls focus
   continuity. `suggestion_flow.blood` and `combobox.blood` coordinate the
   native search input with the [suggestions island](islands/README.md#autocomplete).
4. `detail_session.blood` owns edit conflicts and retries. `crop_session.blood`
   owns gesture rollback, review and transfer decisions. `editor_session.blood`
   gates departure from both. Detail events bind `{session, input, rows}`;
   crop sessions bind `{state, event}`. Crop geometry takes `Map`, `Reveal`,
   `Layout`, `Zoom` or `Reflow` records of measured boxes, never DOM handles.
   A skipped animation is JSON `null`, not an invalid request. `artwork.blood` checks SVG metadata and records;
   native XML parsing and image decoding stay in the host.
5. `creator_launch.blood` resolves templates and history receipts. `creator_edit.blood`
   applies layer edits. `creator_work.blood`, `creator_gesture.blood` and
   `creator_panels.blood` coordinate image import, gestures, export and inspector controls.
   Canvas commands send named studio snapshots through `board.message`.
   Draft submission and retained publication retries are distinct variants.
   Native files and bitmaps stay in the host; receipt parsing uses the original
   response text to distinguish malformed, staged and missing results. Canvas
   drawing, font metrics and live image handles stay in the browser.
6. `file_drop.blood` gates file access. `draft.blood` plans autosave, submission
   and recovery. `upload_queue.blood` and `upload_feedback.blood` drive batch
   controls and receipts. `inbox.blood` and `local_store.blood` validate
   shared rows and blob metadata. Blood orders record and file operations;
   the host issues them within one native IndexedDB transaction. A request
   succeeding is not a commit: wait for the transaction to complete.

### Asynchronous effects

`platform/effects.mjs` runs one named operation at a time from a local handler
map. The first operation starts immediately so clipboard access can use the
original gesture. The transition receives the previous plan, `ok` or `error`,
and the native result. Only explicit snapshots cross into Blood. An empty
`effect` finishes; aborting drops the result without running a successor.
Handlers must also pass the signal to cancellable APIs and check it before
any changes after an internal await. Cancellation does not undo a server write.

1. `application.blood` and `page_read.blood` route page responses and select
   fresh cursors. `PageAction` dispatches through `bindCommands`. Manual
   pagination and restored visits borrow the parent generation and reject
   rows if the mounted depth changed before their response arrived.
   A background refresh checks visit, read generation, mounted
   depth and activity after each batch, before replacing the feed. A late
   completion cannot clear a newer visit's refresh lock or announce an error.
2. Page reads and suggestion lookups each use their own replaceable read
   scope. A changed caret or selection also invalidates a delayed lookup.
   Suggestions use island commands rather than `runEffects`.
3. `creator.blood` advances the publication plan one transfer or receipt
   lookup at a time. A confirmed meme survives an independent template
   failure. `inbox.blood` schedules bounded receipt checks; missed reads do
   not resend an upload. Polling pauses while hidden and stops on detachment.
   Draft writes send the observed revision and return storage faults separately
   from malformed messages. Draft metadata is projected explicitly, without
   copying native files. Keep whole-inbox scans on `board.page` and preserve
   the installed share receiver’s calling convention.
4. `clipboard.blood` chooses image conversion, pixel or link writes and the
   manual dialog. A change to the source suppresses fallback and feedback.

### Host responsibilities

The document initializes one browser dispatcher in `web/runtime.mjs`.
`platform/runtime.mjs` converts scalar arguments to strings for both `board(...)`
and `board.plan(...)`. The latter decodes structured replies. Native objects
are rejected; callers explicitly serialize record snapshots.
Use the raw dispatcher for HTML, text and mixed success/error replies.
Worker requests and separate canvas instances never share browser state.

`platform/dom.blood` describes changes using a separate node enum per screen.
The settings form and suggestion list use Anomaly's `web.View` and `IslandHost`.
`web/account.mjs` forwards native validity, clipping and UTF-16 counts on
input and invalid events; the preview reads the value locally.
Search uses `platform/keyboard.mjs` for active-option tracking and scrolling.
`combobox.blood` caps keyboard selection at 100 suggestions and distinguishes
closing the list from blurring a search with no outstanding feedback.

`platform/dom.mjs` binds only the nodes the caller supplies. An omitted or
null property leaves the element alone; false and empty text clear state.
Keep `ariaDisabled` separate from `disabled` when a pending action must
stay focusable. The adapter updates text, not HTML, and skips unchanged
live text. Draft recovery, crop saves, creator publication
and media retries all use this contract.

Keep decisions that can be tested with plain records in Blood. The host
executes those decisions and owns the resources for each operation:

1. `web/` binds DOM events, focus, history, clipboard, Canvas, media elements,
   IndexedDB transactions and service workers. It coordinates asynchronous
   callbacks, compares live element and request identities, and cancels work
   on departure. File handles, decoded images and pending promises stay in
   the browser. The browser also supplies font measurements, Unicode case
   conversion for captions and localized dates.
2. `worker.mjs`, `http.mjs`, `auth.mjs` and `jobs.mjs` execute requests,
   stream bodies, bind D1 statements, operate R2 and call provider services.
   Web Crypto and the host retain credentials and perform hashing. Blood
   receives digests or comparison results where needed.
3. `rehearse.mjs` and `corpus.mjs` use Node for filesystem isolation,
   streaming hashes, media detection and SQLite transactions. The native
   Blood codec calls ImageMagick and FFmpeg for media processing.

Local checks use synthetic workflows. They do not certify physical Android
share delivery or hosted performance. Follow the [device checklist](../docs/pwa-sharing.md#device-verification)
for installation and sharing checks.

`account.blood` selects focus after queue changes and distinguishes a
refreshed report from a replacement. The browser applies pending state only
when submission begins and restores focus after the dialog closes.

`notice.blood` renders receipts. `undo.blood` tracks overlapping focus, hover and press holds against the
monotonic browser clock. The host schedules the deadline and drives the
progress animation. Blood supplies report and retry labels, the drop effect
and the feedback for a confirmed write. A guest drop offers sign-in without
reading any files.

The most recent undoable deletion shows one dismissible notice for eight
seconds across internal routes where the Navigation API is available.
A shrinking line shows the remaining time unless reduced motion is enabled.
A held press, mouse hover or deliberate focus on the controls pauses the countdown.
Restored cards appear in place without sliding over the feed heading. Initial automatic focus does not pause it. Restoration
stops the timer; failure gives another eight seconds to retry. Dismissal or expiry restores focus if it was
inside the notice. Changing account clears the notice. Missing pages hide the
old content and offer a direct return to the feed. A feed with no available
posts offers upload or sign-in instead of an empty column.
Form writes and Undo wait up to 30 seconds for confirmation. Blood checks
the target ID and processing state before showing success or navigating.
An interrupted request can still commit; check the page before retrying.
Blood routes form submissions to browser navigation, pagination, editors,
creator publication or a known write. Unknown actions are ignored.
Blood selects which writes require confirmation and blocks modified or
repeated Enter. A route change closes the previous visit's confirmations
and suppresses late errors from them. Native confirmation dialogs
focus Cancel by default. Tab to the affirmative action to commit. They
keep the background inert, show progress and block Escape and both buttons
until the operation completes. Deletion checks both the source URL and
the current visit before replacing a detail route. A Random replacement
has ten seconds to return a different post or the page returns to discovery.

Blood routes creator commands and checks that a confirmed discard still
belongs to the current visit. Publication can prepare a new snapshot only
in review. Retries reuse frozen fields; skipping a template requires an
accepted meme. Blood supplies the layer choices and focus changes. Moving, resizing
or typing preserves the active input. Duplicated image layers share the
decoded bitmap until the last copy is removed.
`crop.blood` controls zoom, pan, drag locks, review and save commands.
An upload without a valid ticket stays in review and never starts replacement.
Only an unconfirmed replacement can retry with the same ticket. **View post**
opens a fresh read in a separate tab without discarding the pending crop.
The verification and retry controls switch labels and colors together so the
retry label stays legible. A read can race a late write; it is not proof the
replacement failed.
`editor.blood` validates coordinate pairs, applies ratio presets and moves
handles by one source pixel per arrow press (ten with Shift). Partial drags
accumulate separately for moves and each freeform edge. Ratio presets scale
from one continuous long side before rounding. The outline, coordinates,
review and PNG all use the same whole-pixel rectangle. Apply coordinate
edits as a freeform selection before review. A failed source check can be
retried; close and reopen if the source has been replaced. Selections over 16 megapixels remain adjustable.
When details conflict, Blood compares the draft with the original title and
parsed tags. Only fields edited differently in both windows require a choice,
title first, then tags. Each choice keeps the other field intact. Uncontested
local edits survive, untouched fields take the latest values, and no choice
submits the draft. Review the combined result before saving again.
The same authorized read updates the displayed attribution and Blood’s
accessible action labels without replacing the mounted media player.
Both editors treat a network interruption, HTTP 408 or server error as
unconfirmed and stop waiting for save confirmation after 30 seconds. A timeout
can leave a write in flight. Retry the same change, or close and reload to check the post. Closing alone does not fetch the latest version. A late
response cannot refresh another route. Details remain read-only until retry,
conflict resolution or dismissal. A rejected retry still leaves the first
write unconfirmed, so Blood keeps the submitted values frozen.
Navigation protection depends on cancelable
Navigation API events; the browser controls reload and exit warnings.
Review rereads the image with a 15-second timeout and rejects animated
containers. The Wasm bridge uses Blood's still-image limit before copying
bytes. The browser rejects document types, decodes UTF-8 and parses SVG.
Blood checks the document root, processing instructions and encoding
declarations. The browser sends batches of XML records to Blood,
which checks namespaces, allowed elements and attributes, local fragment
references, dimensions and viewBox geometry. The 16-megapixel cap applies to the crop.
Saved edits confirm on their card. Closing an editor restores the card’s menu trigger. After a crop, image decode rechecks the
focused control against the sticky header and viewport. A temporary PNG bridges
image decoding only for the confirmed owner and exact successor revision.
Save first stages a verified PNG against the owner, post and revision.
Cancel upload or Escape aborts this phase without changing the post.
The subsequent replacement uses a 30-minute receipt. A retry reuses it
without another upload or quota charge. Cleanup retires abandoned objects
after an hour, subject to the normal shared-key checks.
Replacement requires a live upload ticket and a storage key still within
its cleanup grace period. An expired ticket on an unchanged post allows
a fresh upload; a competing edit or deletion blocks replacement.
Cropping preserves the digest used to recognize retries of the initial
upload. Duplicate detection and indexing use the current image digest.

`creator_paint.blood` orders the entire layer stack in one `paint` call.
The browser holds the original images, applies full Unicode case conversion
and caches font measurements. `canvas_image` and `canvas_caption` select
native resources by layer index for this frame only. `canvas_advance`
measures text, `canvas_font` applies font size and stroke, and `canvas_line`
strokes and fills a line. Blood computes wrapping, baselines and inspector
state and returns changed bounds and the view. Only `canvas.wasm` has these
five imports; the upload and share receivers never need a drawing context.
Paste takes the first image file from clipboard items, falling back to the
file list. Handled events, open modals, dialogs and text editors keep their
own paste behavior.
`studio.blood` serializes image decoding, clipboard writes, downloads and
publication previews. Leaving the editor invalidates pending work while
preserving the last completed composition and any review already open.
An earlier PNG callback cannot reopen review after returning to the editor.
Edit details and Edit image tie their dialogs and pending reads to the
current visit. Leaving cancels those reads and skips focus restoration on
the new page. Details and conflict reads have a 15-second deadline. Blood
decides whether navigation should ask, wait or use normal browser behavior.
Opening Edit details or resolving a conflict updates the card title, tag
links and accessible media label from the authorized response in place.
The mounted pages, playback elements and input focus survive that read.
Crop cancellation and timeouts stop waiting even while the browser is
decoding the source or encoding the PNG. Late callbacks cannot start an upload.
Blood validates decoded image dimensions and prepares the publication
metadata for both the finished meme and optional original base. The template
grid searches names and pages newest first in groups of twenty. Template actions
open in a separate popover; only the owner and admins can delete a template.
In short landscape layouts the creator places tools beside the canvas. A labeled
layer detail magnifies small selections when space permits without changing
export dimensions or the selected layer.
Blood edits the selected layer in place. Removing one preserves the order
of the others and releases its bitmap only after the last reference is gone.
Blood resolves creator pointer hits in reverse drawing order and maps each
drag from its starting geometry to natural image pixels. The resize
handle disappears when it would obstruct another layer or leave too little
room to drag. Numeric sizing remains available at every preview scale.
On blur or Enter, Blood restores incomplete fields or rounds and bounds
valid entries in natural pixels.
Caption sizing uses the original single-line proportions. Additional lines
grow the selection, moving it up at the bottom edge. Long words wrap at
grapheme boundaries. Blood splits captions into words and Unicode grapheme
clusters, preserving explicit blank lines. Canvas measures each distinct
string once per caption change. The font shrinks when the block exceeds the canvas.
Create fetches and decodes the bundled font before installing editor handlers.
A failed font request offers the same page retry as a failed Wasm load.
Resizing uses the initial aspect ratio, even after shrinking to one pixel. During
publication, a local base image can also be contributed as a public template.
The creator offers this opt-in only during publication review. Template
reports use the same reasons as post reports and have a separate form from
Delete. Enter in report details submits the report and keeps the editor open.
The base and rendered meme have independent account-scoped submission IDs
in their respective tables. If a response is lost, retry in the same tab:
the client keeps the submitted bytes and retries only missing receipts.
Blood allows five minutes per file transfer and 30 seconds per receipt
request. A timeout preserves the snapshot for another receipt check.
When a creator receipt arrives after leaving and returning to Create, the
remounted editor stays usable and shows a progress or detail link. Only the
visit that submitted the composition automatically opens the result.
Acceptance removes the matching template parameter from that history entry
(on return if necessary), without consuming a new template launch.
Creator uploads retain their verified object and original metadata for 30
minutes. Retry checks for an accepted record, then a pending object, before
retransmission. The final write rechecks the owner, operation, submission,
object key, digest, expiry and retirement deadline after the object read.
Resuming a verified object does not consume another quota reservation.
An identical repeat transfer also returns the existing staged receipt after
checking the stored bytes, without a second object write or quota charge.
Different bytes for an active submission return a conflict.
If a staged object disappears or its digest changes, the board detaches
that key and requests another transfer. The ticket retains the original
digest and metadata, including visibility. A failed storage read leaves
the ticket intact. Recreate local test databases from `schema.sql` when
upgrading from a schema with a non-nullable `creator_uploads.media_key`.
If storage fails before the first publication write, the server marks that
attempt uncommitted. Blood leaves review editable with retry and a way back
to the composition, without sending the template. After an uncertain attempt the original snapshot stays locked
for retry, even if a later upload fails before writing.
After a failed attempt, **Discard local draft** clears the snapshot, canvas
and retry state after confirmation. It leaves accepted memes and templates
alone. Cancel keeps the same submission available for retry.
Blood orders the transfers and selects receipt checks, retry labels and
partial success messages. An abandoned editor cannot start a second
transfer after disposal or redirect another page on completion.
Back and Forward reload the destination after publication even when
the editor was the last source of in-memory drafts.
After the post succeeds, the template can also be skipped. Skipping does
not undo a template save that already reached the server.

The preview accepts 10 MiB stills, 25 MiB GIFs and 100 MiB videos after
signature checks. These checks cannot guarantee decodability. The Worker
computes SHA-256 from the upload, supplies it on the object write and reads
the stored bytes back before committing any post or template. This costs an
extra object read per new file. The Node preview buffers each digest input;
the Worker uses `DigestStream`. The optional
`OPTIMIZER` service binding stages ordinary posts for processing. The
optional `UPLOADS` queue wakes a conversion worker immediately after a new
processing post or retry commits. A wake-up contains only `upload`, not an ID
or media. Each delivery tries the oldest eligible post. The scheduled handler
also checks for missed work and can start up to three conversions and one
indexing job per invocation. Both paths share a three-conversion limit and
atomic D1 leases. A failed queue send does not undo an accepted upload. Conversion failures affect only the claimed upload.
Active processing pages check status every three seconds while visible and
idle, including after a transient read failure. Retrying processing keeps the
same history entry and reuses the stored original. The visible upload list
also checks processing receipts in groups of up to four every three seconds.
Each matching owner and post updates independently to **View meme** or
**Review and retry**. A failed status request leaves **Check processing**
available and never sends the file again. Local cleanup controls are separate
from the processing result. A missing page leaves
tab-local files detached until a fresh read confirms their owner.

### Storage maintenance

`maintenance.blood` compiles the ordered lease, cursor, object and backfill
plans and prepares SQL once per plan. `jobs.blood` supplies job policy. `jobs.mjs` runs the storage operation per row;
a storage failure does not skip later rows, but a database error stops the
page. Scheduled maintenance does not implicitly start a backfill.

Storage maintenance checks up to 32 retired keys per invocation. Failed
deletes retry after one hour without extending upload tickets. An optional
`MEDIA_SCAN=dedicated` also lists up to 256 objects per invocation, resumes
from the saved cursor and waits six hours after a completed pass. **Leave
this unset for shared buckets or incomplete imports**: unclaimed objects
older than one hour enter the retirement queue. The next invocation
rechecks delivery, original, template, undo and upload claims before deletion.
Local tests use synthetic listings only.

### Processing and optional indexing

`processing.blood` checks the processor response against the original media
kind before storage and directs retirement, storage, signature verification
and attachment. A malformed motion fingerprint triggers a separate decode;
an unavailable fingerprint leaves the delivery eligible for backfill.
The index lease excludes copies of bytes already leased or indexed. A later
pass reuses the completed index, including after an interrupted worker’s
lease expires. Without a frame sampler, GIFs wait without consuming an
attempt; images and videos can still be indexed. Model requests include up to 1,000 existing
tag names to encourage consistent spelling.

For an explicit perceptual fingerprint backfill, call `backfillSamples(env,
board, cursor)` from `jobs.mjs` with the database, media and optimizer
bindings. Start with an empty cursor and pass each returned `next` until
it is null. Each call processes up to 16 ready posts lacking fingerprints;
rerun from the start to retry failures. The update checks the revision,
media key and ready status. It queues comparison without touching the AI
index. The normal scheduler never starts a backfill.

The optional `GEMINI` adapter in `provider.mjs` is not bound in production or staging.
Google sign-in is independent of AI indexing.
Blood limits forwarding to that model and Files operations, and only allows
resumable transfer headers on the upload endpoint. The adapter
streams the request body and rejects redirects. The default local configuration has neither binding nor schedule.
Above 12 MiB the adapter supports resumable Google Files
uploads, status reads and deletion. Blood builds the inference request,
validates the model and part count, and selects provenance. The host appends
large media directly to avoid copying it through Wasm. Blood selects processor
endpoints and response limits, builds ordered JPEG parts for GIF requests and
parses the model response. The host enforces the fingerprint (1 KiB),
sampled-frame (1,200,100 bytes) and model (512 KiB) limits while reading,
including responses without a declared length.
Processor fetches have 165 seconds, shared with any fallback fingerprint
request. Inference has 105 seconds, leaving headroom in the five-minute
lease after GIF sampling or Files upload. Blood drops model-generated
speech for images and silent GIFs before indexing.
Blood supplies the upload headers, polling interval and cleanup request.
File transfer and polling share a 135-second deadline and each metadata
response is limited to 64 KiB. Once a valid resource name is known, cleanup
has a separate ten-second deadline even if processing fails.
It accepts at most 20 progress reads and requires the returned file name
and active file URI to match the original upload. The host
attempts deletion even when polling or inference fails. Fingerprint comparisons
use one D1 snapshot for each subject and up to 64 peers. Blood prepares
one optional bulk insert guarded by both revisions and fingerprints, then
advances or removes the cursor only for that same subject revision and
fingerprint. This preserves a replacement job even when a crop produces
the same sample. The writes run in order, not atomically:
if interrupted after insertion, a replay ignores existing pairs. Do not expose
this Worker to public traffic.

`inbox.blood` selects the exact receipt or batch, orders recovery links
newest first and files by their original position in the share,
checks revisions before draft writes and publication, and renders the
accepted, processing and local cleanup outcomes. IndexedDB stores the files.
Replacing a template with a local base or discarding a composition clears
the template parameter while preserving other URL parameters. Canceling
leaves the composition and URL intact. Repeated template parameters are ignored.
Library image reads run independently of navigation, stop after 15 seconds
and are canceled when leaving the editor.
`draft.blood` tracks queued saves, unload warnings, publication and cleanup
retries. Draft and phone-share reads run independently of navigation and
quick file selection. Readiness counts omit empty audience groups. If the
server does not confirm publication, check your posts before retrying.
If another tab removes a pending phone file, Blood
releases its preview but keeps any accepted post link on return.
`creator.blood` tracks each publication receipt independently and
selects the next transfers after a partial failure. The browser holds the
files and executes the transfers. Manual drafts use the existing IndexedDB
schema. Blood validates the saved
audience and file metadata against the stored blob before editing or publishing.
Blood constructs the IndexedDB record and chooses whether to keep, replace
or delete the blob inside the same revision-checked transaction.
Metadata edits leave the existing blob in place. Invalid file selections
preserve the current draft. To access drafts retained
on the same origin after migration, the optional `DRAFT_SCOPE` must match
the previous client URL exactly and viewer IDs must be preserved. Otherwise
drafts use a separate `blood` namespace. Pending shares use the existing
origin-wide inbox. With the Navigation API, quick-upload selections and
creator compositions stay in tab memory during internal navigation. Each
return checks the viewer before reattaching the controls. Reload clears these
selections. Without navigation interception, leaving the page discards them.
Conflicting writes block the detailed upload editor until the user confirms
reloading the saved draft. Quick upload stays available during recovery.
Blood checks the displayed draft against the stored revision, title, raw tags
and audience before publishing the stored file. An unsaved browser autofill
change or malformed quoted tag stops the transfer and keeps the editor open.
Adding tag chips preserves the exact CSV. Only removing a chip rewrites
that list. Incomplete quotes and pastes too large for a bounded chip preview
stay in the text field. Creator and detailed upload share the same metadata
validation.
Blood snapshots the ordered transfer list with each file's title, receipt
and audience in groups of 128, carrying the audience counts between groups.
Blood supplies the browser's group size and title read limit. File drops
append only to a mounted manual queue and leave phone receipts isolated.
The browser adds a selection before recalculating the list and sends it
sequentially. During transfer, Blood reports progress against the frozen
total. The browser recalculates the queue once after the batch settles.
The Chromium test submits 257 synthetic files to a mock transport and
checks ordering, receipts and title reads. During submission it observed
257 title reads, down from 33,153 with the upload adapter at `990c36e`.
Titles over 300 UTF-8 bytes stay editable and are excluded
from publication until shortened. Batch audience changes still apply to
these files, even when every title needs correction. Failed transfers lock
the original title and audience. Retry skips accepted rows. Blood checks
the raw successful response before releasing a file; an empty HTTP 204
keeps the file available for retry.
After a detailed upload succeeds, retrying failed IndexedDB cleanup only
repeats the local write, preserving the link to the accepted post. A newer
revision in another window replaces retry with a confirmed reload; never
clear that revision on behalf of the accepted post.
File drag cues distinguish guest sign-in, phone handoffs and busy transfers.
Guest drags request copy delivery for the sign-in notice without reading files.
Blood builds ordered phone receipts and opaque redirect URLs inside the
pending-byte transaction. A single Blood call checks existing bytes and
receipt IDs before accepting a new group. Receive, review and stored-file
checks pass typed metadata directly to `web_snapshot`, not through the
scalar argument limit. The snapshot spans the entire transaction so a batch
cannot bypass membership or byte checks at a chunk boundary. Replies may
span multiple UTF-8 slices. As with IndexedDB `getAll()`, available browser
and Wasm memory still limit very large inboxes. Blood uses ordered tree sets for
receipt membership, avoiding unseeded hashes in freestanding Wasm. Review
order still comes from the saved positions. Duplicate positions block only
the affected review. Gaps after partial cleanup and distinct per-file
timestamps from the previous receiver are valid.
Text in the `files` field rejects the entire
batch. Guest sign-in from the menu and the page preserves the same receipt.
Quick upload, detailed drafts and creator submissions validate successful
responses in Blood. A missing or malformed publication receipt keeps the
local file and submission ID for retry, even after an HTTP 200 response.
Blood validates stored metadata and compares each selected blob's size and
type in one IndexedDB read transaction. Ambiguous membership or a transaction
failure blocks the review and offers a retry. Within a validated receipt,
a missing or mismatched blob becomes a removable, non-publishable row. Its
bytes never reach a preview; readable siblings remain available. Pending
groups appear newest first; review uses the sender's file order.
Review and back links preserve unrelated query values and the fragment.
Quick and detailed uploads share a
publication lock, including keyboard submission. Failed transfers have an individual
Retry file action. Blood excludes failures from bulk audience changes and
new submissions, and restores the original audience when retrying.
Before each phone transfer the browser rechecks receipt membership and
acceptance, including after waits for earlier files. This is not a lock
against simultaneous sends. Acceptance sets a `board:accepted-share:` marker
by local file ID until deletion commits. A new review retries cleanup without
queuing the file. If localStorage is unavailable, the marker protects only
the current document. After acceptance, `uploads.blood` removes the file from review even when
IndexedDB deletion fails. Retry local cleanup keeps the post link and only
repeats deletion. A failed removal before submission keeps the file editable.
Blood keys phone reviews by receipt type and ID, ignoring unrelated URL
parameters. Repeated or conflicting receipt parameters select no files.
With the Navigation API, known internal destinations keep the header visible
while a fresh authorized read runs. Fast reads skip placeholders. Slow reads
show a Back control where available; opening a visible picture keeps the
outgoing card in place while waiting. Only dimension hints are cached by
media URL in the tab, not post responses. A direct creator-to-detail handoff
uses the submitted canvas dimensions to reserve space for that post while
its authorized media loads. The review stays inert until the route changes or
the slow-read placeholder appears. The detail page never reuses preview pixels.
Still images that finish loading after the detail mounts fade in briefly unless
reduced motion is enabled. Back restores the source card and
reading offset. For a matching detail, `visits.blood` aligns the inert outgoing
card at the saved top immediately. Native scrolling can move it while the first
read runs; measure it again before replacing the detail. The progress line and live announcement
replace a floating notice. Fresh data is still required for the surrounding
stream and its actions. Before the page shell loads, the static Board mark
works without the browser module and stays still with reduced motion. New destinations focus a heading unless a more specific
control has taken focus. Reload, sign-in, downloads and external links use
native navigation. Short status messages overlay rather than displace the
page. Motion preferences apply to menus, confirmations, card transitions,
swipe feedback and the mobile header. While switching queues from the keyboard,
admin navigation links remain available but stale moderation controls are inert.
If you tab to another queue while waiting, that link retains focus when the
read finishes. Short landscape screens put brief titles and bylines on one
line without cropping the artwork.
Conflict messages distinguish a still-failed item from its replacement.

Legacy `type` and `sort` parameters are removed from the homepage in place.
The homepage shows an accessible loading status, heading and placeholder
cards during Wasm compilation and the initial read. Retrying a failed read
preserves in-memory edits and dropped files. A failed Wasm load offers a reload.
`build.sh` concatenates the scoped stylesheets after `board.css` in cascade
order, serving a single `styles.css`. `motion.mjs`
handles browser geometry, `account.mjs` handles account focus and form states,
and the route adapters own their DOM events. See the [product overview](../docs/product-overview.md)
for the Blood-specific controls, selection and recovery rules.

Search groups up to five creators with at least one visible ready post. The
three newest visible posts per creator **in the requested format** become
previews. Format does not affect eligibility for People. Search separates
`people.identities` from `people.previews` so a profile can appear without
a preview. SQLite excludes
preview media from every page of content matches using the same key as
ranking: verified digest, or post ID if the digest is missing. Author-only
queries return just the groups; author plus post terms search content.
The original post link on an exact duplicate is restricted to that copy's
author and moderators; eligible viewers can still browse all visible copies.
The compact post header groups title, author and age beside the audience
icon and actions. Untitled cards keep a visually hidden heading for keyboard
stepping; the timestamp is the visible permalink. The editor updates this
state without replacing the media. A native popover holds secondary post commands at all widths. Blood positions
it relative to the trigger. Page scrolling dismisses it; scrolling inside
it does not. Resizing repositions it with focus and report text intact.
Post reads include only the viewer’s own open-report flag. While open, a
receipt replaces Report across reads and R does nothing. If no other
commands remain the trigger disappears and focus moves to the receipt.
Touch swipes and circular 44px desktop buttons with centered chevrons
move between cards. Blood tracks the primary touch and
cancels a swipe on a second touch, a control, a dialog or pending navigation.
A swipe suppresses its own playback or link click, never the next deliberate press.
The keyboard prefix expires after 900 ms. Modified keys, text editing and
composition cancel the prefix. Opening an editor cancels pending Next.
Profile headers include a joined month, avatar or initial, and an owner-only
settings link. Post counts reflect authorized loaded cards, with `+` while
more can be fetched. Image descriptions and OCR each get a separate text
budget for screen readers. Volume and context expansion reuse the existing
browser preferences; audible autoplay resets on reload.
Detail and profile links use `returnTo` and accept the earlier preview’s
`from` alias. Blood validates each level of profile → post → discovery
and rejects cycles, unrelated parameters and duplicate destinations.
Detail pages warm one upcoming candidate and release its media on departure.
Blood builds the same revisioned delivery path for preloading, public
previews and rendering. It checks the current post and mode before reusing
a discovery request and ignores late replies while a dialog is open.
Missing revisions, unsupported kinds and repeated IDs skip preloading.
The destination reserves space for the post until a fresh authorized read
completes, including when a warmed candidate is selected.
Only detail and Random have side arrows. List stepping focuses the title
without a visible highlight; blurring it restores normal Tab styling.
Next and Random share a pending navigation lock. J/L and H/K navigate
while arrow keys retain their native behavior. An unrecognized G chord
cannot trigger a standalone post action. While discovery waits, E can interrupt to edit;
destructive shortcuts and automatic content refresh stay suspended.
Next follows Latest from profiles and text searches, keeps a format-only
search filter, and consumes the preselected result in Random. New Random
links use `mode=random`; `random=1` remains readable. Blood ignores
ambiguous or repeated mode parameters. Previous requires the Navigation
API entry key recorded by a detail step to match the preceding post.
A pasted URL or new tab starts with Previous disabled.
Blood limits discovery to ten seconds and distinguishes failed reads from
empty results. Departing the route or opening an editor suppresses late
errors as well as late navigation. Random launched on a profile returns to
that profile, including when it has its own parent post.
Blood selects the return destination and available undo action after writes.
Blood interprets decoded image dimensions, frame availability and errors.
Retry media reloads only the failed resource. Video controls stay below the
picture in normal and fullscreen modes. The Play/Pause button describes the
indexed scene and OCR (or title). Fullscreen swipes never switch posts.
Blood chooses the closest eligible autoplay candidate (at least 60% of the
whole player, including controls), keeping the owner on ties. Focus and
keyboard steps restrict candidates until scrolling; resizing still checks
visibility. Only manual playback overrides the threshold while in view.
An observed scroll away from a selected card’s position clears targeting
immediately, even if scrolling returns before the next animation frame.
Blood resolves shortcut targets and
controls mute, volume restoration and the sound preference. Only M can
fall back to a playing video without an explicitly selected card.
Explicit mute and volume choices synchronize all mounted players. Blood
distinguishes explicit sound choices from browser notifications, so a
muted autoplay fallback leaves the session sound preference intact. It
also clamps seeks to the known duration and formats the playback clock.
Pause and seek completion refresh the slider between playback ticks. Focused
sliders accept session letters while retaining native arrow keys. A guest
must activate the report link explicitly to start sign-in. Browser
APIs drive playback. `autoplay.blood` tracks the owner and attempt number
for each mounted list. Keyboard selection (including a still image) or
explicit playback holds priority until scrolling. An audible autoplay
rejection can retry muted once; a later pause, owner change or page exit
invalidates that retry. Pause never changes sound. Play on the picture or
transport enables session audio before playback unless the viewer explicitly
muted or set volume to zero. Reload clears an active sound grant without
turning default muted autoplay into an explicit mute.
Appending results binds only the new cards. Existing players keep their
playback position, pending play attempt and explicit pause through pagination.
Blood selects the clipboard operation and checks the current media identity
before fallback and feedback. GIFs initialize once per mounted button so
adding another page preserves an explicit play or stop. Stop and a switch to
reduced motion show the browser poster, not a frame-accurate pause. Its
canvas passes long presses through to the original GIF. Video
controls remain mounted on errors; retry reloads the player without a page
reload. Touch volume previews a change before release. A canceled gesture
keeps the previous sound choice; canceling a seek restores its starting time.
On the selected card or current detail, `y` sends `CopyCard` directly to the
media element without a form or footer button. `Shift+y` copies the direct media
URL. Both use a per-media pending lock and announce results in the live region. Keyboard help (`?`)
lists both actions. Clipboard denial leaves a selectable URL if link copying also fails.
`y` copies PNG bytes directly and falls back to the same authorized
`/media/post/ID?v=REVISION` URL used for playback. Other stills are converted
to PNG in canvas. R2 suffix and omitted range bounds are normalized before
checking byte spans. A range covering the entire file still returns 206; a
full request or ignored range returns 200. A stale revision returns 404 after
a crop. Existing encoded object-key URLs and the local `/source/ID` route
remain readable subject to the same audience checks.
On background refresh, the selected post keeps focus on its surviving title,
media or action control. A selection canceled by scrolling is not restored.
Blood permits content refresh every 15 seconds and on focus. Editing,
playing video and active pagination suspend content refresh. When multiple
pages are mounted, refresh reads through the loaded depth with new cursors
before replacing the view. This includes safety, duplicate and failed-index
queues and costs an extra request per appended page. Blood rechecks the
read generation, page depth and current activity before replacing the
view, even when pagination finished during the refresh.
Report actions check admin status, the open report and its exact target
in the same write. `apply_report_decision` applies the selected report’s
moderation action in the same statement that records the decision, moderator
and time. Dismissal invalidates pending actions. Direct hides never close
reports. Unavailable posts and templates leave the queue; undo restores
unresolved reports.

Fresh databases use `schema.sql`. For an existing Blood database with
`resolve_moderated` and `resolve_template`, back up first and apply
`upgrade-reports.sql` once while writes are paused, before starting this
version. Verify the new `report_queue` index and `apply_report_decision`
trigger. The upgrade preserves rows and statuses. Unknown creation times
sort before dated reports, tied by ID; missing historical attribution stays
unknown. Fresh snapshot conversions preserve `_creationTime` and `resolvedBy`.

Signed-in pages still check the current viewer while idle between writes.
Blood checks the visit, read generation and current activity again when a
viewer response arrives, so late replies cannot interrupt a newer read or write.
An account change drops in-memory selections and reopens the current route
with fresh authorization. Blood also checks role changes when the account
stays the same. A role change on a secondary read remounts the route
in the same document, retaining that account's uploads and composition.
A denied admin read clears mounted controls even if focus has moved and
displays the same unavailable page as an unknown route. Navigation cancels
outstanding page and suggestion reads.
Blood selects native navigation, cancellation or interception to preserve
in-memory drafts. It retains the last 100 reading positions per tab in session storage.
Native form submissions and intercepted traversals save the outgoing position
without waiting for a link click. Prefer an existing history state key, then
the Navigation API entry key; never replace state during a traversal.
Blood checks the history key, anchor ID, page count and scroll coordinates
before restoring a position. Invalid records fall back to ordinary navigation.
Blood also selects the allowed parent route at each return link and clears
obsolete homepage filters. Random after deletion uses the same discovery
request and timeout as Next.
Page, pagination, viewer and creator Wasm requests have a 15-second deadline
per read. A stalled initial page offers Retry. A stalled refresh keeps the
mounted content and allows the next scheduled check. If a write, dialog or
pagination starts during refresh, a late missing-page reply cannot replace
the active UI. Session revocation still clears private controls. Repeated `report`
parameters never open a form after sign-in.
Reports have their own form so Enter in the details field submits the report,
and moderation actions omit draft report text. Post menus remain open
when the viewport height changes while typing.
A discovery return rebuilds fresh cards and prefers the visible card that
opened the destination over the first card peeking above it. Duplicate review
identifies the pair and side so a repeated post returns to the right card.
If the post moves beyond the saved depth, Blood checks up to three more pages
before falling back to the saved offset. The first positioned view does not
wait on unrelated media. For up to three seconds, late changes above the
post are corrected before paint. User input, navigation or the ten-second
total deadline stops restoration, including pending pagination.

## Search

Blood derives the search and tag bindings and routes empty searches to
the feed. `search.blood` parses up to 24 terms (1,024 UTF-8 bytes). Combine text,
quoted phrases and `type:`, `author:`, `tag:`, `title:`, `description:`,
`ocr:` and `transcript:` clauses. For example, `type:video author:"Example
Creator" transcript:"good morning"` requires all three conditions. Invalid
queries return HTTP 400 and keep the text available for editing. Format-only
errors and empty results offer direct format choices. Mixed text searches have
removable format, creator and tag filters.
Inside quoted values, `\"` represents a quote and `\\` a backslash.
Tag links and suggestions use the same escaping.
The field shows the query; the text-results heading is screen-reader only.
Title matches stay highlighted. Press I or use **Match reasons** to show or
hide excerpts below post actions. This starts off for new searches. The
reading bookmark retains only the switch value alongside position hints,
not the excerpts.
Search excerpts, expanded details and owner corrections share the labels
**Text in image**, **Text in GIF** and **Text in video**. The video transcript
is a named region outside the indexed-context disclosure.
Blood adds `focus=transcript` to links from a video transcript excerpt.
The detail view reads the query from a validated search return link. Next
keeps that return destination and drops the highlight. Legacy `from` links
continue to highlight without an explicit focus parameter.
Search excerpts and full video transcripts highlight the first occurrence
of each applicable term. Quoted phrases cannot span separate tags when
the post has structured tag lists. Overlaps merge, dotted
acronyms keep their original punctuation and quoted phrases remain literal.

The Worker binds parsed terms as JSON. SQLite scores authorized posts by their
strongest matching field for each term, then breaks ties by time and ID. The
first page can include up to 15 creator previews, at most three per profile.
Format-only queries use `latest_by_format` and skip text scoring and creator
lookups. As on the feed, the earliest visible ready copy represents the group.
Text searches retain the best-ranked matching copy instead.
Blood uses Unicode simple lowercase for search terms and canonical tags.
The build produces `server/boundary.json` from Blood's Unicode alphanumeric
tables. SQLite tries a short boundary pattern first, then checks non-ASCII
sources against this generated class. Literal case patterns escape SQLite
wildcards. The browser maps highlight offsets back to the original UTF-8
text, including punctuation and case changes that alter byte lengths.
`foo.bar` requires both words; `U.S.R.` also matches `usr`. A term can match
the start of a word from three characters. Terms of 2–64 characters tolerate
one edit (two from seven characters) or a reverse prefix of at least three
characters. These fallback matches rank below literal hits. Single-character
terms require a complete word. Locale-specific and multi-character case
mappings remain limited. For typos and reverse prefixes, Blood supplies
case pairs by character position. SQLite splits text at Unicode separators
using the same generated character classes as literal search. Hosted D1 caps
GLOB patterns at 50 bytes. Blood splits the Unicode ranges at complete range
boundaries under that cap. SQL looks for literal occurrences with `instr` and
checks their neighboring characters, never using a search term as a pattern.
People search checks each distinct visible creator name using the same word,
prefix and typo rules, retaining stopwords. Quoted phrases and explicit tag
filters skip typo matching. Tag suggestions use a registry prefix range;
creator suggestions accept a leading `@`. Empty prefixes do not trigger reads.
Quoted content phrases treat runs of ASCII whitespace as one space, while
highlights preserve source tabs, line breaks and punctuation. Explicit tag
and creator values keep their original internal spacing.
Natural-language queries use
the original English stopword list. Stopword-only queries, creator names,
explicit fields and quoted phrases remain literal. Text and format results use
level-two group headings and level-three post titles. For example, `type:gif`
and `/search?type=gif` show **Browse GIFs** above **Latest GIFs**.
When only content matches, the group heading stays available to screen readers.
The search combobox exposes its expanded state and current selection.
Suggestions pause during input method composition and range selection.
Static completions are immediate; Blood delays remote lookups by 120 ms
and limits each to 15 seconds. Blood completes the token at the caret, including quoted names, and preserves
later clauses. Invalid submissions keep the current page and report the syntax
error on the search field. Direct search links are checked independently.
User tags retain quoted CSV values in a JSON array for exact matching.
AI tags also use quoted CSV for display and JSON arrays for exact matches.
Owner corrections bind to the current media revision and register tags as
user entries. The correction marker survives offline conversion and exact
index reuse; replacing the image clears it along with the index. Ranking currently scans
eligible rows; measure D1 read costs against a representative synthetic dataset
before considering a production rollout.

Card selection expires on any vertical scroll, including movement before
the next animation frame. The mobile header separately ignores movements
under three pixels and stays visible near the top or during menu/search use.

## Offline conversion

`sh build.sh` also builds `offline/convert.wasm`. Both the local converter
and `d1.mjs` require it. `transfer.blood` selects the runtime tables, orders
checks and emits size-bounded SQL. Node owns SQLite, file permissions and
row-by-row replay verification. Blood validates IDs (up to 128 ASCII letters, digits, underscores
or hyphens), hashes and inventory records, serializes tags, and selects
index retry counts and retirement deadlines. `projection.blood` supplies
the content collection list, validation queries and SQLite mappings.
Google subjects use a temporary table. Neither accounts nor user profiles
enter the content archive. User corrections take priority over imported AI
tag origins, and shared keys keep the latest applicable undo deadline.
Node reads local files, computes SHA-256 and runs the SQLite transaction.
Before commit, the converter rebuilds near-duplicate pairs for ready posts
with current fingerprints. It uses the online Blood matcher in pages of 64,
not archived candidate lists. The initial sweep is quadratic within each media
class; allow time for it when measuring the final conversion. Later media
changes still queue comparisons, and missing samples need separate backfill.

Use only synthetic snapshots for local development. Keep all data outside
source control. `node rehearse.mjs SNAPSHOT NEW.sqlite [KEYS.json]` reads
`TABLE/documents.jsonl` for users, authAccounts, memes, memeIndexes, templates,
reports, tagRegistry, exactMediaGroups, mediaFingerprints and retiredMediaKeys.
Provide empty files for empty tables. Conflicting account mappings and orphaned
posts roll back the SQLite conversion. The converter also rejects malformed
verified hashes, duplicate indexes and orphaned ready, pending or failed
indexes. The optional inventory is a JSON array
of R2 keys. A failed check exits with an error; discard the output on failure.

The converter retains IDs, creation times, audience, R2 keys, owner links,
Google subjects, roles, visible index content and reports. Legacy private
visibility maps to hidden. Source content is also kept in a local-only table
for fields without a runtime mapping. Users without a Google subject require
identity reconciliation. Sessions are excluded and users must sign in again.
For byte checks, run `node rehearse.mjs SNAPSHOT NEW.sqlite INVENTORY.json MEDIA_DIR`.
Supply an independent JSON array of `{ "key": "images/example", "size": 123,
"sha256": "<64 lowercase hex characters>" }` entries. The verifier streams
each distinct referenced object from `MEDIA_DIR` and compares its size and
SHA-256, including retained originals and template files. Extra objects are
ignored. A retained original with a verified post digest must also match
that digest. The delivery file may have a different encoding. Where originals
are already gone the check only establishes agreement with the inventory.
The offline projection selects distinct referenced keys and verified originals.
Offline verification and Worker uploads share Blood's size and digest checks;
Node and the Worker stream bytes through their platform SHA-256 implementations.
The inventory must cover active records and pending owner restores. A finalized
post or template deletion no longer requires reclaimed bytes. A deleted post
marked as owner-deleted without a pending reclaim job cannot be restored.
Keys shared with active records still require verification.

### Local D1 and R2 rehearsal

After the build, `node smoke-worker.mjs` runs a synthetic conversion and
imports it into a fresh local D1 database using pnpm and Wrangler 4.118.0.
It seeds two local R2 objects, starts the bundled Worker on loopback and
checks search, guest visibility, preview metadata and exact media bytes.
Wrangler's `--test-scheduled` hook runs one maintenance pass. The local
asset routing exception for `/__scheduled` keeps the SPA fallback from
swallowing that test. The test checks the retirement queue and removes its
temporary state. It does not configure a hosted schedule or model service.

For an independent synthetic rehearsal, run `node d1.mjs SNAPSHOT.sqlite NEW.sql`
on a freshly converted, closed snapshot after media verification. Keep both
files outside Git. The new owner-only SQL file contains Google subjects and
private content. It includes the schema and runtime records, not sessions,
source archives, corpus paths, upload tickets or media bytes. Unmapped users,
foreign key errors and statements over 100,000 bytes stop export. Import
only into a new disposable database; never retry against a partial import:

```sh
pnpm dlx wrangler@4.118.0 d1 execute DB --local --persist-to NEW_DIRECTORY --file NEW.sql
```

For the stricter [cutover rehearsal and rollback procedure](cutover.md), use
`rehearse.mjs --cutover` with an independent inventory and local media bytes.
Both export paths replay generated inserts locally and compare runtime rows.
There is no live export, production import, write freeze, domain switch or
rollback automation. A local conversion cannot authorize a cutover.

### Private staging

From `board-blood/`, run `node smoke-worker.mjs --staging` after building
and authenticating Wrangler to the staging account. This starts a loopback
probe with a remote service binding. Only exact asset and fixture GET paths in
`stage-probe.mjs` are forwarded, without caller cookies or credentials.
The check compares every deployed asset against `dist/` (including nested
modules), checks public WebP bytes, guest search, hidden content and preview
markup, and requests the opening view with a fixed `X-Board-View: feed-v1`
header. Keep the allowlist aligned with a clean build; `verify-stage.mjs`
compares the two. It does not import data,
run maintenance, or deploy the probe. Never expose the probe publicly.

Keep all staging configurations in the ignored `.wrangler/stage/` directory.
For `probe.json`, replace the placeholder with the private Worker name:

```json
{
  "name": "board-stage-check",
  "compatibility_date": "2026-08-02",
  "main": "../../stage-probe.mjs",
  "workers_dev": false,
  "preview_urls": false,
  "services": [
    { "binding": "BOARD", "service": "STAGING_WORKER", "remote": true }
  ]
}
```

For a new isolated environment, create a dedicated empty D1 database and
private R2 bucket. Base `.wrangler/stage/wrangler.json` on `wrangler.jsonc`
using strict JSON. Set a unique staging Worker name, `main` to `../../worker.mjs`,
`assets.directory` to `../../dist`, and bind only the staging database name
and ID and staging bucket name. Omit `/__scheduled` from `run_worker_first`.
Keep `workers_dev` and `preview_urls` false with no routes or media scan.
Start without cron, credentials or external processors. Use synthetic data only.

`node smoke-worker.mjs --fixture` writes `.wrangler/stage/import.sql` once.
After confirming the account and all three staging resource names, use
Wrangler 4.118.0 to import this file into the empty staging DB and upload
`./fixtures/ceramics-cat.webp` as `image/webp` to both
`images/0` and `images/1` in the staging bucket. For an authorized staging
release, inspect `pnpm dlx wrangler@4.118.0 deploy --dry-run -c .wrangler/stage/wrangler.json`
before running the same command without `--dry-run`. Only the Worker is
redeployed on subsequent builds. The fixture and storage stay in place.

#### Browser access

Copy `probe.json` to `browser.json` in `.wrangler/stage/`, give it a distinct
local name and set `main` to `../../stage-browser.mjs`. This is a separate
interactive bridge, not the read-only smoke probe. Never deploy either one.
Use a dedicated browser profile and run from `board-blood/`:

```sh
pnpm dlx wrangler@4.118.0 dev -c .wrangler/stage/browser.json --ip 127.0.0.1 --port 8913 --log-level error
```

Open `http://127.0.0.1:8913` on the same machine. The bridge forwards only
Board cookies and selected request headers (including `feed-v1` for the feed),
rejects cross-origin writes and
leaves OAuth redirects to the browser. The hosted app needs `APP_ORIGIN` set
to this exact origin. The Google web client redirect is
`http://127.0.0.1:8913/callback`. Use a separate staging client. Do not sign
in with a real account until identity retention, removal and any production
reuse are agreed. Google subject, name and avatar are persisted in staging D1.

#### Processing and indexing

Run `sh build.sh` before packaging **either** Worker: the private codec
adapter also imports `server/worker.wasm` to select the allowed routes and
container startup policy. Build the [native Linux codec](../board-codec/README.md) and copy
`codec.example.json` to `.wrangler/stage/codec.json`. Replace `STAGING_CODEC`
with the private service name. Use `pnpm dlx wrangler@4.169.1 deploy --dry-run -c .wrangler/stage/codec.json`
with Docker running. This container configuration requires the newer Wrangler.
Deploy only to the authorized staging account. Bind the private codec as
`OPTIMIZER` on the app Worker. Leave `GEMINI` unbound and `MODEL` unset.
`triggers.crons` set to
`["* * * * *"]` runs maintenance once per minute even when the browser is closed.
Remove the trigger and redeploy to stop scheduled use. No public routes are needed.

For immediate processing, create a staging-only Cloudflare Queue with zero
send delay and 600-second message retention. Bind `UPLOADS` in `queues.producers`
and use the same queue in `queues.consumers` on the app Worker. Set
`max_batch_size: 1`, `max_batch_timeout: 0`, `max_concurrency: 3` and
`max_retries: 2`. The periodic trigger remains the fallback if a wake-up is
lost or all slots are in use. Local preview and tests need no hosted queue.

Use Wrangler's interactive secret prompts from `board-blood/` for approved
staging credentials. Never commit credentials or use production grants:

```sh
pnpm dlx wrangler@4.118.0 secret put GOOGLE_CLIENT_ID -c .wrangler/stage/wrangler.json
pnpm dlx wrangler@4.118.0 secret put GOOGLE_CLIENT_SECRET -c .wrangler/stage/wrangler.json
```

The staging scheduler runs media optimization, fingerprint comparison,
existing index reuse and cleanup without sending media to an AI provider
or consuming inference retries. New uploads do not need an AI index to
become ready.

### Offline backup corpus

`node corpus.mjs SNAPSHOT.sqlite INDEX.sqlite LIBRARY NEW_DIRECTORY` takes a
local Board database, a meme-index SQLite file and a flat directory of
hash-named files. Both databases are opened read-only. Use synthetic inputs.
The new directory contains `board.sqlite` and only newly added objects under
`media/`. Keep the input snapshot's media alongside these additions. Treat the
output as private: `corpus_source` includes the original paths and provenance.

Blood selects the earliest joined current administrator (ID breaks ties),
checks SHA-256, detected MIME against source kind, size and tags, and creates
ready public posts without transcoding or inference. Confirm that administrator
matches the intended owner before using any output. Replaying a recorded hash
preserves subsequent edits and deletions. A matching post without a corpus
receipt stops the import for manual reconciliation. Failed runs remove the
new directory; an existing output directory is never reused.
