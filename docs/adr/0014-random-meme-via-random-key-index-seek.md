# ADR 0014 - Random Meme Discovery via a Random-Key Index Seek

Date: 2026-07-17
Status: accepted (per-meme random target superseded by ADR 0056)

## Context

Issue #66 asks for a "Random" nav action: land on a random public, ready
meme's detail page, with repeated clicks yielding varied results, never a
private or hidden meme, and no cost growth as the `memes` table grows. Issue
#157 tightens that outcome: from a detail page, Random must not select the open
meme when another eligible post exists or discard return context on a no-op.

Convex has no native "random document" primitive, and two easy-looking
approaches don't hold up:

- **`.collect()` the eligible ids and pick one client- or server-side.** Reads
  the entire `public`+`ready` partition on every click — the exact full-table
  scan the acceptance criteria rule out, and it gets slower as the library
  grows toward the planned large import (ADR 0010's stated pressure).
- **Skip a random offset via `.take(n)`.** Convex pagination has no
  cursor-by-offset; simulating one still means reading up to `n` documents
  server-side, and `n` has to grow with the table to keep the skip range
  meaningful.

Randomness inside a Convex **query** also needs care: a query is expected to
be a pure function of its arguments (re-running it with the same arguments
against unchanged data should return the same result). Calling `Math.random()`
directly inside a query body would make two calls with identical arguments
diverge, which the framework doesn't forbid outright but works against.

## Decision

**A denormalized `randomKey: v.optional(v.number())` field on `memes`, seeked
through a three-field index.**

- Every meme gets a `randomKey = Math.random()` once, at insert
  (`insertProcessingMeme`). It is never rewritten — it has no relation to
  recency, votes, or any other field, just a stable, uniformly distributed tag.
- A new index, `by_visibility_and_status_and_randomKey` (`["visibility",
  "status", "randomKey"]`), lets `randomKey` be seeked _within_ the
  `public`+`ready` partition rather than across the whole table.
- The public query `getRandomMeme` takes a **client-generated `seed: number`**
  in `[0, 1)` — the client calls `Math.random()`, not the server — plus an
  optional raw `currentMemeId` route value. The query normalizes that value and
  seeks the first `public`+`ready` meme with `randomKey >= seed`. It reads at
  most two rows so it can skip the current meme, then wraps to at most the first
  two rows in the partition if needed. If no different eligible meme exists,
  it returns `null`. The work stays O(log n) and bounded independently of table
  size. Two calls with the same arguments against unchanged data return the
  same result; the client supplying a fresh seed drives variation.
- The nav "Random" button calls this query as a one-off `client.query(...)`
  (not the reactive `useQuery` hook — a single click-to-navigate has no ongoing
  subscription to keep live). On detail routes it supplies the open id and
  navigates only when the returned id differs. A no-result or defensive same-id
  result leaves the current URL, including discovery return context, untouched.
- `randomKey` stays `optional`, same reasoning as `searchText` (ADR 0010): a
  schema push validates every existing document, so the field ships before a
  backfill can populate it. A bounded, idempotent `backfillRandomKey` internal
  mutation (mirroring `backfillSearchText`) assigns keys to pre-existing rows
  post-deploy.

## Consequences

- Lookup cost is one indexed `.take(1|2)` plus, only when needed, one bounded
  wraparound `.take(1|2)` — O(log n) via the B-tree index, not O(n). This holds
  as the table grows, satisfying the "no full table scan" criterion directly.
- Because visibility/status are the index's leading fields, a private or
  non-`ready` meme is structurally unreachable — it isn't in the index
  partition `getRandomMeme` seeks, not merely filtered out after the fact.
- Rows missing `randomKey` (pre-backfill legacy rows) sort first and are
  reachable only through the wraparound branch until `backfillRandomKey` runs
  — a temporary skew toward the un-backfilled tail, not a broken or
  permanently unreachable meme. Deploy order: ship the schema/query change,
  then run the backfill once.
- Distribution is only as uniform as `Math.random()` and the spread of
  existing keys; with very few memes (or many memes sharing near-identical
  keys from a low-entropy RNG) the seek can be mildly biased toward
  keys following a sparse gap. Not a concern at this table's scale, and no
  worse than the alternatives.
- `getRandomMeme` returns `null` both when the partition is empty and when the
  current meme is its only eligible row. The nav can distinguish these from its
  route context, show the appropriate inline message, and avoid navigation.

## Rollout review for current-meme exclusion

- **Readers and writers:** `getRandomMeme` is the only reader of the two random
  indexes and remains a one-off client query. Meme creation/import/fixtures keep
  assigning stable `randomKey` values; no writer, aggregate, schema, index, or
  persisted meaning changes.
- **Compatibility and order:** `currentMemeId` is optional, so old frontends
  continue to call the new backend with unchanged behavior. Deploy the backend
  before the frontend because an old Convex validator rejects the frontend's new
  argument. No row migration or backfill is needed; old and new rows coexist as
  before. Roll back the frontend first; the backward-compatible backend may stay.
- **Visibility and authorization:** exclusion is applied only after the existing
  indexed guest or authenticated partition is selected. Guests still reach only
  public, ready, safe rows; users and admins still reach public, ready rows. Tests
  cover all three viewer classes while excluding a current safe meme.
- **Cost and reactivity:** each click reads at most four indexed documents across
  at most two queries, writes nothing, creates no subscription, and adds no
  contention. Cost is constant with table size.
