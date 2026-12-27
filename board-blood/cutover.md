# Blood production cutover

## Live operations

The existing custom-domain Worker is an origin-checking gateway. It forwards
requests unchanged through its `BOARD` service binding to the private Blood
Worker. Keep `workers_dev` and preview URLs off. `gateway.mjs` owns only the origin check and forwarding. For a new environment,
copy `gateway.example.json` to `.wrangler/release/gateway.json` under this
package, substitute the gateway and private Worker names, and match the
HTTPS origin and custom domain. Do not deploy the example or replace the
gateway with the local app configuration. Production accepts writes; the
legacy database is paused and is **not** a current replica.

Use the protected production configuration, not the checked-in local or
staging configuration. Before releasing, check the target account, save the
current versions of both Workers, run `pnpm test:blood` and inspect a dry run.
Verify `APP_ORIGIN`, the legacy draft namespace, both Google secrets, assets,
the live D1 database, dedicated private R2 bucket and `OPTIMIZER` service.
Keep `MODEL`, `GEMINI` and optional bucket-wide scanning unset. Configure
`UPLOADS` as a producer and the same queue as a consumer (batch size one,
zero batch timeout, concurrency three, two retries), with a one-minute cron.
Check guest and signed-in access, denied media, asset bytes, upload progress,
queue consumption and comparison progress after a release.

For an incident, stop writes and background changes, preserve current D1
and R2, then prefer a compatible Blood fix or version. Do not route directly
back to Convex: reconcile intervening writes first. The procedures below
apply to a separately authorized migration or recovery rehearsal only.

## Application updates and phone shares

Release the private app Worker and its complete `dist/` together. Include
nested `platform/` modules, the lazy island host and its license. Compare the
asset manifest and bytes on private staging; verify both ordinary and opening
feed reads and service-worker registration. Do not copy staging bindings into
production. No D1 change is needed for the split browser modules.

An installed share worker keeps its script graph, but fetches Wasm **at share
time**. Test both directions before switching versions:

1. Install the previous module worker in a disposable browser profile. With
   it still controlling the page, serve the candidate assets. The old script
   must still find the zero-import `/creator.wasm` and save both a single
   file and a batch. Let the updated receiver activate and repeat; it uses
   `/uploads.wasm`. Check the redirect and both IndexedDB stores each time.
2. For a return to the combined editor build, prepare a separate copy of the
   previous Worker and assets **plus `/uploads.wasm` from the outgoing release**.
   Verify the exact file and `application/wasm` response before switching.
   A plain version rollback that omits it breaks new incoming shares until the
   older receiver takes over. Keep the compatibility asset for returning devices.
   Test the still-installed new receiver and then the reactivated old receiver.
   Never clear site storage to update a receiver; that also removes local work.
3. The compatibility module supports sharing, not an earlier editor API.
   A tab left open across a release can mix lazy editor modules. Finish or
   save work first and reload before opening Upload or Create again. Creator
   compositions are memory-only. If a share reports the receiver unavailable,
   reopen the app, check the inbox and retry the original files if absent.

This is an application rollback only. Preserve current storage, authorization,
queue configuration and draft scope. If new receipts or saved drafts are not
readable by the earlier version, roll forward instead.

## Offline rehearsal

Use synthetic input by default. From the repository root run `pnpm test:blood`
and the [Chromium checks](README.md#run-locally) on the candidate commit. In
`board-blood/`, with the [unpacked snapshot and independent media inventory](README.md#offline-conversion)
in a private directory outside the checkout, run:

```sh
umask 077
node rehearse.mjs "$SNAPSHOT" "$WORK/new.sqlite"
node rehearse.mjs --cutover "$WORK/new.sqlite" "$INVENTORY" "$MEDIA_DIR" "$WORK/new.sql"
```

Use new output paths for every attempt. Keep the SQLite file closed between
steps. The second command opens it read-only. It requires a mapped admin,
checks archive counts for posts, templates and reports, rejects unfinished
uploads, and verifies all referenced objects against the supplied sizes and
SHA-256 digests. Supply the **full bucket inventory**, not just referenced keys.
Legacy single-use retirement markers survive successful deletion. The gate
rejects malformed markers or retired keys still present in storage, including
unreferenced ones. Absent keys remain in the offline archive; they are not
scheduled for deletion in the new bucket. Investigate failures
at the source; never delete retirement rows or invent identity mappings to pass.
The exporter rejects unmapped accounts, replays its SQL statements in memory
and compares all eight transferred tables by primary key, including visibility,
ownership, role and report fields. Budget memory for the runtime projection.
Use only output from a successful run. Preserve the aggregate counts and an
independent checksum of the final SQL alongside the snapshot provenance.

This detects transfer errors, not omissions from the original export. Compare
source totals and audience, status and role breakdowns independently, including
failed posts, pending restores, templates, tag provenance and open reports.
Confirm the inventory comes from the same frozen source. A local replay does
not test hosted D1 limits, R2 delivery or sign-in.

## Before taking a real snapshot

1. Agree who can access the export, encrypted storage locations, retention and
   deletion dates, and which production resources and grants may be reused.
   Store credentials separately. Never copy sessions or authorize production
   with a staging grant. Keep snapshots, inventories and SQL out of Git and logs.
2. Rehearse a candidate release on private staging using synthetic data. Back
   up and test restore before applying `upgrade-reports.sql` once to an older
   Blood database. A fresh database uses `schema.sql` from the export directly.
   Do not apply the upgrade to a fresh import. Keep staging off public routes.
3. Prepare a distinct Worker, empty D1, private R2 copy, optimizer and upload
   queue. No public media origin. Keep cron, queue consumers, bucket scans,
   `MODEL` and `GEMINI` off for validation. Confirm the production origin and
   Google callback `/callback`, preserving the legacy callback for rollback.
   Check quotas, import duration, media copy time and the maintenance window.
4. Test client upgrades on the same origin: existing tabs, installed PWA,
   pending phone shares, upload drafts, old media links and sign-in return.
   Test the reverse transition too. Users must sign in again; confirm the
   existing profile and role return rather than creating a second account.

## Legacy freeze and rollback checks

Use [Convex deployment pause](https://docs.convex.dev/production/pause-deployment)
for the **production** backend only after explicit approval. This is downtime,
not read-only mode: media authorization, reads and writes stop. Pause skips
cron ticks but queues scheduled work for resume. It does not prevent operator
edits, deployments or existing external uploads.

1. Record the legacy Worker version, custom-domain assignment and callback.
   Stop deploy automation and administrative edits. Close upload clients,
   drain active jobs and inspect scheduled work, especially storage sweeps.
   Put the whole origin behind maintenance (503, no-store), including asset,
   media, API and callback paths. A cached app can still call Convex directly.
2. Pause the verified deployment in its dashboard. Verify a known harmless
   query returns a **paused function error**, not just an HTTP status: even
   HTTP 200 can contain an error. Rehearse mutation denial with synthetic data
   only. Do not send a real write as a probe. Stop if exports are unavailable
   while paused or any writer is still running.
3. Wait at least 15 minutes after the last possible presigned PUT issuance
   (current SDK default: 900 seconds; recheck on dependency changes). Allow
   clock skew and drain uploads already in flight. Compare complete inventories
   including ETags and sizes before and after the final copy. Investigate any
   drift before proceeding. Never use the rehearsal DB as an import target.
4. Before new writes, rollback means blocking the origin again, stopping the
   new stack, confirming the legacy callback and restoring the recorded Worker
   and domain assignment. Review queued jobs **before** resuming Convex.
   Check the old shell, login, authorized and denied media, and direct reads
   before lifting maintenance. A local route rehearsal is not verification of
   Cloudflare custom-domain reassignment or hosted OAuth.

## Authorized switch and recovery

1. Record the current Worker version, route, bindings, callback, jobs and
   recovery owner. Demonstrate a restore and route reversal on isolated data.
   Agree on a maximum outage and a stop time. No switch without an approved
   plan for reconciling new writes after launch.
2. Freeze writes **at the legacy backend**, including existing clients and
   direct API callers; hiding the UI is insufficient. Drain uploads and stop
   producers, scheduled writes, cleanup and old media reclamation. Verify the
   freeze. Take a consistent final snapshot and media inventory, repeat the
   offline checks, and verify recovery copies before any route change.
3. Import into the new empty database and copy the verified media to its own
   private bucket. Never replay a partial import. Compare hosted data to the
   frozen source and verify object bytes, not just counts. Keep both stacks
   closed to public writes and background changes. Test guest, member, owner
   and admin access, including denied media and unfurls, search and moderation.
4. With explicit go-ahead, switch the route behind maintenance access. Check
   static assets, API and OAuth together. Any wrong account, unexpected public
   media, missing content, broken login or exceeded window is a stop condition.
   Before accepting new writes, revert the route and callbacks to the verified
   legacy versions on failure, confirm private access and resume legacy jobs
   and writes only after the new stack is quiescent.
5. Opening writes is a separate decision. Enable the upload consumer and
   scheduled maintenance only on the new stack, verify optimization and
   fingerprinting without inference, and monitor errors, latency, queue depth
   and storage. **After new writes, do not simply route back.** Freeze both
   stacks, preserve D1 and R2 changes and reconcile them before reverting, or
   roll forward. Retire the old stack only after acceptance, recovery checks
   and explicit approval under the retention agreement.

The repository does not automate the production freeze, hosted transfer,
traffic switch or reverse synchronization. These are operator gates, not
capabilities implied by the rehearsal command.
