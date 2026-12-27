# ADR 0078 — Blood on Cloudflare

Status: accepted. Supersedes the React and Convex runtime choices and the
production indexing default in ADR 0074. Existing product rules for audiences,
ownership, attribution and recoverable deletion remain in force.

The browser, creator, Worker and offline converter share Blood policy via Wasm.
JavaScript supplies the browser, filesystem and Cloudflare APIs. A thin public
gateway preserves the app origin while allowing the private application Worker
to be released independently. Google sign-in maps the provider subject to an
existing profile; sessions are not copied between backends.

D1 is authoritative. Media lives in a dedicated private R2 bucket. Queue and
scheduled work share processing leases; a private native Blood processor uses
local media tools. Fingerprinting and duplicate review work without inference.
Keep previously indexed content and corrections; do not generate new AI indexes
in production.

This removes the second application and deployment path. It also means there
is no reverse replication. After writes, a route change cannot restore the old
stack safely. Preserve and reconcile data before any such recovery. Keep the
[offline converter](../../board-blood/README.md#offline-conversion) for verified
imports, not for replaying snapshots over a live database.
