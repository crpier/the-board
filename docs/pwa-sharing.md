# Android PWA sharing

The web/PWA is the supported phone client. Receiving a share does not publish it;
publication requires app sign-in. Published media uses backend authorization. See
[media HTTP checks](runtime-testing.md#authorized-media-http-responses) for served
media behavior and [existing-installation guidance](android-retirement.md) for
unsupported native APKs.

## Workflow and boundaries

Install The Board using Chrome's menu on Android. Normal icon launch starts at
`/`, the regular feed. The manifest keeps its existing app ID
and root scope and registers a multipart POST Web Share Target for image/GIF/video.

Choose **Share → The Board** in Photos. Sign in if prompted. Quick upload
opens with just the files you shared. Preview or remove individual files and
add optional titles. Choose visibility next to each title. To start with the
same audience for several files, use **All ready files…** first, then
change individual exceptions. This applies only to files ready at the time;
new files start Public and failed files retry with their original audience.

**Public** is the default. **Signed-in only** lets every signed-in member see
that meme, not just you. It cannot become Public after submission. Check the
counts for each audience before tapping **Publish**. Nothing uploads on receipt.
Use **Back to manual upload** for the file picker or a saved editor draft.

Keep the page open during transfer. Each file is a separate meme. Once the
board accepts it, the app removes the local copy, not the original in Photos.
Server-side optimization can finish later. Retry a failed transfer individually;
for a processing failure, retry optimization instead of uploading again. A
local cleanup warning does not mean the upload failed. If interrupted before
confirmation, check your posts before retrying.

### Pending files and privacy

The service worker receives a multipart POST to `/share-target`, commits the
whole batch to IndexedDB and redirects to `/upload?share=<local-id>` (one file)
or `/upload?shared=<local-batch-id>` (several). Only opaque identifiers cross
navigation, never filenames or bytes. Both page and menu sign-in return to
the same receipt. There is no `/shared` route. Shared text and links aren't
supported.

To resume an interrupted share, open **Pending phone shares** on the regular
upload page and review the matching group. The same account can leave and
reopen the review in this tab without losing titles or visibility choices.
Reloading, closing the tab or changing accounts clears those settings but
keeps pending files. Recheck the audience before publishing: a fresh review
defaults to Public. A share never replaces the separate single-file editor draft.
Pending files belong to the browser profile rather than an account. The app
doesn't encrypt, sync or back them up.
Signing out doesn't erase them. Anyone with access to the profile may be able
to read them. Keep originals in Photos in case the browser clears site data.

The Board has no file-count limit or hourly meme quota. You can share, for
example, 50 small images together if they fit within **100 MB per share**
and **250 MB pending** across all shares. Each image can be up to 10 MB,
GIF up to 25 MB and video up to 100 MB. The sending app may limit how many
files it shares at once. If pending storage is full, finish or remove earlier
shares before sharing again. Invalid batches, insufficient space and storage
failures do not partially save. Unknown or empty MIME types are rejected
rather than guessed from filenames.

### Persistent upload editor

**Upload one with details** uses `the-board-upload-drafts-v1`, separate from
pending phone shares, with one draft per backend URL and server-resolved
viewer ID. No JWT is decoded or persisted by draft storage. Sign-out hides
the editor draft; the same account can resume it after sign-in. Account
selection in the UI is **not encryption**: browser-profile/site-data access can
expose local bytes. The editor discloses this, along with eviction risk.

Restoration gates editing and publishing in this form. The file and metadata commit
atomically; metadata keystrokes do not repeatedly copy a video. Changes are serialized
and coalesced without a debounce timer. “Saving” changes to “Draft saved” only after
commit. Wait for the latter before closing/sharing again; forcibly killing a page
before commit can still lose its latest edits. Quota/restore failures are visible,
retain the last committed snapshot, and block editing/publication until resolved.
Retry saves local state only, never publishes. Unsupported picks leave the existing
draft intact.

Cross-window writes use revision comparison, not last-writer-wins. A stale window is
blocked rather than overwriting another saved draft; this is not live tab syncing.
Reloading the saved version requires confirmation and drops uncommitted edits in
that window. Discard/publication clear the editor file and metadata but retain a
small empty revision marker to reject resurrection by older windows. Publication
failure keeps the draft. Publication success with local cleanup failure is still
reported as success, with local cleanup retry; do not publish again. Interruption
between server success and local cleanup is not an exactly-once protocol—check the
feed before explicitly retrying an uncertain publication.

Creator compositions remain memory-only. No background upload, persistent upload
progress or cloud draft synchronization is introduced.

## Service worker and updates

The worker only handles same-origin POST `/share-target`. It saves locally and never
uploads files, accesses tokens, caches authenticated pages/media/API responses, or
publishes. Other requests remain network-only. There is no offline app-shell promise
or guaranteed background upload; you may need to reconnect to review a share.
POST/303/GET prevents refresh from replaying a successful share.

The build copies `/share-worker.mjs` and its module dependencies.
Normal worker activation is used (no forced skipWaiting); a first activation claims
clients. Existing windows may need closing/reopening after an update. Old workers that
still redirect to `/shared` are deliberately unsupported; no alias is retained.
Wait for the new receiver to activate before verifying the new flow. Previously
saved files remain under **Pending phone shares**. Old copies have no record
of whether you posted them; remove any you no longer need. Deploy the
entire build, including worker chunks, manifest and 192/512 PNG icons. The Cloudflare
Worker routes `/share-target` first and fails explicitly if a POST reaches the server
without a local receiver; it must never masquerade as a successful SPA response.

Do not force-reload existing clients: in-memory work cannot be migrated by a
service-worker update. Frontend/worker deployment requires production approval.
Existing installations may retain their old launch URL until Chromium refreshes
installed manifest metadata; do not promise an immediate update or force users to
clear site data (which would delete local drafts and shares). Verify icon launch
and share routing on an updated installation as well as a fresh one.
Don't delete an installed service worker as a rollback:
a correction must preserve or explicitly retire its receipt protocol and pending files.

## Browser checks

Run `pnpm test:browser` with synthetic fixtures. The browser test checks
receipt handling and draft reload, not Android share-sheet delivery.

## Device verification

Use disposable PNG/GIF/MP4 fixtures and an HTTPS test origin. Check installation,
real gallery/share-sheet delivery and direct review for one file and several.
Try sharing more than 20 small images from a gallery that supports it.
Choose Signed-in only for one meme, leave the rest Public and check the
counts before publishing. Remove a different file and verify that the
remaining choices stay with the right previews. Compare original bytes and
metadata, verify preview playback and confirm that a share leaves any existing
editor draft intact. Check sign-in return,
account isolation and draft restoration after sign-out/reauthentication and a
fresh-page relaunch. Test whole-browser process death separately; closing a page
or stopping only the installed wrapper does not exercise it.

These checks require no publication, backend media upload, moderation or deletion
of user content. Background uploading, exactly-once publication, an offline app
shell and iOS incoming sharing are not supported guarantees. Keep private device
screenshots and share-sheet contact suggestions out of public artifacts.
