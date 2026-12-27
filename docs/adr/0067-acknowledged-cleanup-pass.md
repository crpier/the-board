# Cleanup acknowledges posts, not selections

The no-Previous/reset-only decision below is amended by
[ADR 0070](0070-reopen-cleanup-review-history.md). Acknowledgement, authorization
and transactional progress safeguards still apply.

Cleanup is a shared per-post checklist, not a reversible browsing history or a
media-duplicate grouping. Selecting/preloading a post leaves it pending. Advancing
after media readiness acknowledges it and selects another pending post atomically;
confirmed admin Hide records completion with moderation. Only pending posts are
selected, including equal ordering keys. A bounded catalog sweep before completion
catches missing entries; publication/import/restoration enqueue transactionally.

We choose no repeated **completed** posts plus recoverable unfinished work, rather
than pretending exactly-once screen display is possible across crashes or multiple
clients. An interrupted post can resume, and two clients can display the same
unfinished post. Media readiness plus explicit departure is evidence of a review
opportunity, not human attention or full video playback. Selection versions and
source checks prevent stale/retried acknowledgements from consuming unseen work.
An explicit reset invalidates old versions and is the only intentional replay.

Legacy reviewed history is preserved: resetting it would violate no-repeat intent,
while claiming it proves successful historical loads would be false. New guarantees
apply to remaining/new work. Old move calls fail closed rather than inferring media
readiness. This deliberately requires new native binaries for cleanup advancement;
additive state fields and backend-first rollout keep stored data compatible. Do not
roll back to the old viewed-on-selection writer after this cutover.

Progress is shared reviewed/pending/unavailable status counts, not a random-order
rank. The displayed denominator is reviewed + pending; unavailable is separate.
Simple transactional counters on the existing shared state make the admin-only
subscription an O(1) read, avoiding a catalog scan on every acknowledgement. All
queue status writes use one accounting helper. Legacy rows acquire an optional
accounted marker in resumable pages; the helper counts an unaccounted row's new
status exactly once, so normal writes can interleave safely with initialization.
Incomplete/reset counts are hidden. Counts cover queued posts and grow as new or
missing catalog posts are enqueued. Backend rollback must preserve the accounting
writers and markers as well as the acknowledgement protocol.
