# ADR 0049 - Durable Meme Cleanup Browsing Session

Date: 2026-08-27
Status: accepted (shared hide/delete removal behavior superseded by ADR 0054)

## Context

The temporary Meme cleanup queue required an admin to press "Reviewed / keep"
after every meme. Keeping a meme is the default outcome, so the button added work
without recording a meaningful moderation decision. The queue also exposed only
the current item. An admin could not revisit an earlier item or inspect the
completed Meme Index beside the media.

The random detail session already has the right interaction model. Horizontal
movement changes memes, vertical scrolling remains available for detail content,
and visible Previous and Next controls make swiping optional. Cleanup needs the
same interaction, but its order and progress must survive browser sessions.

## Decision

Meme cleanup uses the shared meme-session navigation component. The stable
random key on each cleanup item defines its durable order. Convex stores the
current cleanup item, and the existing `reviewed` status now means that the item
has been viewed. Loading an unviewed item marks it viewed. There is no keep
action.

Previous and Next seek adjacent available cleanup items through a random-key
index. The current item and every viewed item remain in the queue, so navigation
works in both directions after a reload. If new pending items sort before the
current end position, Next wraps to the first pending item after the admin
reaches the end of the existing sequence.

The session reports completion when no pending items remain. Completion does not
remove the current meme or disable movement through earlier viewed items. Hiding
or deleting the current meme marks its cleanup item unavailable and advances to
an available item. Each cleanup view returns the full meme detail model, and the
Meme Index starts expanded below the card.

The position and progress remain shared among admins, matching the previous
single cleanup-state record. This tool coordinates one production cleanup pass,
not separate assignments per admin.

## Rollout review

- Adds `memeCleanupItems.by_randomKey` for bounded adjacent-item seeks.
- Reuses existing cleanup items and state. No backfill is required.
- Existing `pending`, `reviewed`, and `unavailable` rows keep their meanings.
- Old completed queues with no current item reopen on the last available item.
- Every navigation mutation reads bounded batches and rejects non-admins.
- Rollback can restore the explicit advance button without changing persisted
  cleanup data.

## Consequences

Keeping a meme requires no click. Admins can inspect indexed content and move
through the cleanup pass with the same controls used on detail pages. The queue
can say when all current work has been viewed while preserving its position and
history across browser sessions.

Random-key collisions are not expected from generated keys. The adjacent seek
uses strict random-key bounds, so manually inserted duplicate keys would behave
as one position and should be avoided in fixtures and operational writes.
