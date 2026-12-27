# ADR 0056 - Durable Exact-Media Groups

> Voting and vote-based ranking are retired by [ADR 0065](0065-retire-voting.md).
> The remaining decisions below retain their original scope.

Date: 2026-08-29
Status: accepted

## Context

Exact-byte detection stored `contentHash` and an immutable `duplicateOf` link on
each later upload. Those fields were sufficient for an uploader/admin warning and
for copying a Meme Index, but not for grouping discovery or engagement.
`duplicateOf` describes what existed at upload time; using it as a mutable
representative would erase provenance and break when that post became Hidden or
Deleted.

Grouping also raises independent audience, integrity, voting, and read-cost
problems. A guest-safe representative may differ from the representative visible
to authenticated members. Existing users may have voted independently on several
copies. Hydrating every card by scanning copies and their authors would amplify
reactive feed reads. Finally, the browser-computed hash was intentionally advisory:
a custom client could lie without crossing an authorization boundary. That is no
longer acceptable once a hash can suppress discovery or redirect engagement.

## Decision

Introduce an **Exact-media group** with its own durable id. A group owns shared
engagement counters and separate earliest-ready Public and member representative
references plus one stable random key. Meme rows hold group membership plus
denormalized representative, random-key, and alternate-presence fields. Feed, Top, Random, and continuation can therefore select
representatives and order by synchronized counters through indexes without a
per-card group scan. Direct meme URLs and authorship remain post-specific.

`duplicateOf` remains immutable upload provenance and is never used as the group
id or rewritten when representatives change. Hiding removes a post only from the
Public projection. Deletion removes it from both projections. The earliest
remaining eligible post becomes the replacement, so a Hidden original cannot
suppress a Public copy for guests.

Fresh uploads are grouped only by server-computed SHA-256 of the original R2
bytes. A Node action streams the object through SHA-256 before the meme insert and
rejects a mismatched browser checksum. Imported hashes remain trusted because the
corpus importer already verified every object byte-for-byte. Hashless legacy rows
receive isolated singleton groups.

Group vote intents use one row per user and group. A retained `null` intent marks
a cleared vote so an older migration row cannot resurrect it. During migration,
the latest intent timestamp wins when a user previously voted on several copies.
Old per-post vote rows and counters remain the read model and rollback source in
the widened deployment while every live vote is dual-written to the group model.
The cutover changes voting to the group model only after verification.

Rollout follows widen-migrate-narrow:

1. Add optional membership/projection fields and new group/vote tables; write
   groups for new memes, dual-write vote intent, and keep existing reads.
2. Run resumable meme and vote backfills, then verify every group projection.
3. Cut discovery and voting reads to groups, expose alternate posts, and verify
   production behavior.
4. Require group membership and remove the temporary migration module. Retain
   legacy vote rows until rollback confidence is established.

## Rollout outcome

The widened migration grouped every production meme, materialized historical
vote intent, and verified all audience projections before cutover. Board-wide
feed, Top, Random, and continuation now read representative indexes. Search
keeps relevance by choosing the first matching post per group in its accumulated
page stream. Creator profiles stay post-specific. Detail pages load alternate
attribution through a separate bounded, paginated query. Voting reads and writes
the group model; representative meme counters are synchronized transactionally
for board-wide Top ordering, then a bounded asynchronous fan-out converges the
post-specific creator-profile Top indexes. After production verification, the
completed migration functions and component were unmounted; legacy per-post vote
rows remain retained as rollback data but are no longer written.

### Older development deployments

Production verification did not upgrade every personal dev database. Those
ungrouped rows remain visible on author profiles but are absent from board-wide
representative indexes. Retain `legacyExactMediaGroups.backfill` as an explicit,
internal upgrade path for small dev datasets: one post and at most 200 historical
votes per atomic transaction, with dry-run support and refusal above that limit.
This reuses the live group/representative and latest-vote-intent helpers rather
than adding legacy fallback scans to discovery. Larger histories still require a
staged migration. The upgrade never trusts an unverified legacy hash, never
re-publishes Hidden posts, and skips posts already grouped.

## Consequences

Group identity, upload provenance, and audience representatives have separate
meanings and lifecycles. Representative changes require only the group row, the
old representative, and the new representative; hot discovery reads remain
index-backed. Alternate attribution can load as a bounded detail-only query rather
than multiplying every card read.

Server-side hashing adds one streamed R2 read to publication and moves the AWS S3
client into runtime dependencies. This is the integrity cost of making exact-byte
identity affect product behavior. A hash verification failure rejects the publish
and removes the uploaded object.

The widened release intentionally changed no visible discovery or voting.
Rollback before cutover was a code revert because old vote rows and counters
remained current. After cutover, rollback requires deliberately selecting the
retained legacy model rather than reinterpreting group votes as independent post
votes.

Perceptual similarity remains outside this identity. It may create advisory
relationships later, but cannot silently merge Exact-media groups.
