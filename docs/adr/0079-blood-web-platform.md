# ADR 0079 — Keep the Blood web platform independent of application policy

Use a [workspace package and scoped host modules](../../board-blood/platform/README.md)
for reusable browser and Worker operations. Synchronous imports borrow bytes
for replies and Canvas operations; asynchronous APIs run in the host and
return outcomes to Blood instead of retaining Wasm pointers across awaits.

The host owns native objects, credentials and explicit maps of allowed nodes,
actions and endpoints. Blood owns application decisions, including access
checks, query selection and cancellation policy. Bind D1 parameters from one
ordered statement plan rather than a callback per parameter: the latter
requires extra mutable host state without eliminating asynchronous execution.

Keep the package independent by building a second consumer without the
application workspace. Package the matching Wasm and host modules together.
