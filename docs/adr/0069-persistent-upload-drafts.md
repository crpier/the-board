# Persist account-selected local upload drafts

> [ADR 0075](0075-pending-phone-shares.md) separates phone share review from
> the editor. Only manual editor work uses this persistent draft.

Android Web Share Target delivery opens a fresh document, so retaining an editor
only in React loses file/title/tag/visibility state even though incoming originals
survive. Persist one upload draft per backend deployment and authenticated,
server-resolved account in browser-local IndexedDB, independently from the pre-auth
share inbox. Restore before enabling edits or handoff; do not persist tokens or turn
this into a background/exactly-once upload queue. Creator compositions are unchanged.

Unlike the previous memory-only editor, sign-out hides rather than erases the draft,
so reauthentication can recover it. UI account separation is not app encryption or
backup; someone with browser-profile/site-data access can inspect the bytes, and
clearing/eviction can lose them. Disclose this and provide confirmed discard. The
inbox deliberately retains its separate, signed-out/profile-local access model.

Commit file and metadata atomically, while updating metadata without rewriting the
blob. Use transaction-local revision comparison to reject stale writers rather than
silently choosing the last window; clearing retains an empty revision tombstone to
prevent resurrection. Only committed saves are recoverable. Failed saves remain
visible and block publication; a server publication success followed by failed
local cleanup is still success, with a local-only retry rather than republishing.
