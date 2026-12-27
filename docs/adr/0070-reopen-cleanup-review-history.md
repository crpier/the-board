# Previous reopens shared cleanup review history

Amending ADR 0067, Previous now returns the most recently reviewed available post to
pending and selects it atomically; the abandoned selection remains pending. This is
an undo of review completion, not read-only history or an undo of moderation. It is
shared across administrators/devices, works after completion, and uses the same
selection-version guard as Next to make retries/stale clients harmless.

Use one monotonic review-order counter on shared state and an indexed order on each
reviewed queue item, rather than a timestamp (ties) or an unbounded history array.
Reopening clears that item's order and review attribution; re-review assigns a new
order. This is an active review stack, not an immutable audit log. Next still selects
from normal pending random-key order; we do not add a second forward-history stack.

Legacy reviews acquire random negative order once in bounded indexed batches; new
reviews use positive monotonic order. Preserve real review timestamps/status/counts
rather than inventing historical times or resetting completed work. Old and new
rows then use one navigation path. Unavailable history is skipped in bounded committed
batches, while Hidden ready posts can reopen without undoing their visibility.
