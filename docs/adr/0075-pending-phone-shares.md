# Keep phone shares only until submission

A phone share can open a fresh document before sign-in. Keep the atomic local
receipt from [ADR 0068](0068-local-pwa-share-inbox.md), but open its files
directly in Quick upload. Copying one file into the [persistent editor](0069-persistent-upload-drafts.md)
or asking users to select a batch again adds a step and can conflict with a draft.

Delete each local original by ID when the server accepts that file, not when
the whole batch finishes. This avoids accumulating copies and lets users retry
only failed transfers. The server already has the source for optimization retries.
Reuse the file's opaque ID as the per-author submission key so a lost response
need not produce a second post. Local deletion and remote acceptance are not
one transaction: record acceptance before deletion and retry cleanup separately
rather than offering to publish an accepted file again.
