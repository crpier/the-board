# ADR 0038 - Index-Backed Top Feed Sorting

> Voting and vote-based ranking are retired by [ADR 0065](0065-retire-voting.md).
> The remaining decisions below retain their original scope.

Date: 2026-08-13
Status: accepted

## Context

The homepage and creator profiles described their fixed newest-first order with
inert text. Cards already exposed live upvote and downvote totals, but those
reactions had no discovery role. Sorting an accumulated client page would be
misleading and would break pagination; ranking must happen before each bounded
page is selected.

## Decision

The homepage and creator profiles share an explicit Newest / Top segmented
control. Newest remains the default. Selecting Top writes `sort=top` to the URL,
combines with the homepage `type` refinement, participates in contextual return
URLs, and is sent on every cursor page request.

Top means **most upvoted**: descending `upvoteCount`, with Convex's appended
`_creationTime` index key making newer posts win ties. The UI says “Most
upvoted” rather than implying a time-decayed trending formula or a net-score
calculation. Downvotes remain visible reaction context but do not reduce this
ranking.

Add covering upvote-count indexes for every existing public-feed and profile
visibility partition, including guest Safety Flag and homepage media-type
partitions. Both feed queries accept one additive optional `sort: "top"`
argument; omission keeps the existing creation-time indexes and behavior.

Top's index is mutable when a vote changes. A reactive homepage first-page
change replaces locally accumulated Top pages rather than combining pages from
different rankings. Creator profiles already replace accumulated pages when
their reactive first page changes. Late cursor responses are ignored after the
active sort or filter changes.

A creator's “Latest post” date can no longer come from the first displayed card
because Top may lead with an older post. `getProfile` now performs one bounded,
authorized newest-row read and returns its creation time. The activity count
continues to derive from loaded profile pages as established by ADR 0037.

## Rollout review

- **Persisted data and migration:** no fields or persisted meanings change.
  Every existing and new meme already has the required `upvoteCount`; adding
  indexes needs no backfill, and old/new rows coexist without special handling.
- **Readers and writers:** `listPublicMemes`, `listProfileMemes`, and
  `getProfile` are the changed readers. The sole ordinary vote-count writer,
  `votes.castVote`, already updates `upvoteCount` transactionally with vote
  rows; import and development seed writers already initialize valid counts.
  Meme lifecycle, moderation, indexing, random, search, and detail readers do
  not select through the new indexes.
- **Authorization and visibility:** each Top index branch repeats its Newest
  sibling's exact public/ready, owner-private, guest-safe, authenticated-user,
  and admin selection constraints. Tests exercise guest, authenticated,
  owner, and admin paths, including media refinement and Safety Flag behavior.
  `getProfile` uses the same three viewer partitions for its latest-date read.
- **Bounds and contention:** each active feed keeps one cursor-paginated,
  five-item reactive first page and bounded cursor reads. `getProfile` adds one
  indexed `.first()` read; no collection scan or per-card query is added. A vote
  updates the same meme row as before, now maintaining additional database
  indexes, but adds no documents, transactions, subscriptions, or aggregate
  ownership. Top-page invalidations are bounded to subscribed index pages.
- **Deployment and rollback:** deploy backend first so indexes and the optional
  argument exist before the frontend emits it. Old clients omit `sort` and keep
  working. Rollback the frontend to remove the control, then the optional
  backend branches if desired; leaving unused indexes is safe. No verification
  job or data rollback is required.

## Consequences

Reactions now power a clear, shareable discovery mode on the two feed-like
surfaces where users expect ordering. Pagination remains index-backed and
visibility-safe. This intentionally does not add Trending: that would require a
separately specified time window or decay model and clock/materialization
strategy.
