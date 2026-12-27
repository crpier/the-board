# Owner media replacement preserves post identity

Owners may crop a published still image and replace its media in the existing
post, rather than creating an edited-copy post. The post's ID, author, timestamp,
metadata, visibility and reports remain stable. The alternative (always creating
a new post) preserves historical pixels but breaks the requested in-place editing
workflow. There is no edit Undo/version archive; a preview and explicit confirmation
make that destructive boundary clear. Reports remain about the post, not a retained
snapshot of the reported image.

A fresh PNG upload is validated and hashed server-side. The commit rechecks owner,
lifecycle, the expected source URL, and that no meme/template claims the new key.
Reusing the same already-committed key is idempotent; a different intervening edit
or deletion refuses a stale save. No caller-supplied key is deleted on failure.
The existing claim-aware sweep handles old/orphaned bytes, preserving shared media.

Exact-media membership and audience representatives move atomically with the media
key. Original `duplicateOf` provenance is retained but only displayed as a current
match while hashes still agree. Indexed content/search/safety derivations reset
and regenerate; provider writes/failures carry the media key they indexed. An
optional `mediaEditedAt` marker also rejects unversioned pre-rollout jobs after a
replacement, without invalidating ordinary jobs on untouched posts. The additive
field needs no backfill; old clients continue reading the same post view model.

The browser uses `react-image-crop` for mouse/touch/keyboard selection, then canvas
for bounded natural-resolution PNG output. Cropping is the first UI, not a server
proof that submitted pixels are a crop: this is an owner-authorized image replacement
endpoint. Server authorization, MIME/size metadata and streamed hash verification
remain authoritative; edits never change visibility or auto-publish a new post.
