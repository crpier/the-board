# Runtime checks

Run `pnpm test` for both Blood packages, codec, Node and local Worker checks.
`pnpm test:browser` starts its own synthetic preview and checks hardware WebGL.
For manual tests run `pnpm dev`; sign in at `/login?return=/` on loopback.
Use [the PWA checklist](pwa-sharing.md) on a separate HTTPS test origin.

## Back from a meme

Use the app router with a feed long enough to load several pages. Check both
an installed app and a browser tab.

1. Scroll past the first five posts. Note a visible title and its distance from
   the top of the screen, then open that meme without scrolling the feed again.
2. Expand the indexed content and scroll down the detail page. Use system or
   browser Back. Check that the **first visible cards** include the same meme
   at the same height. A correct final position alone isn't a pass. Throttle
   pagination and record the transition: while the saved card is unavailable,
   expect restoration feedback, not the top of the feed or unrelated posts.
3. Repeat with **Back to latest memes**, then from Search and a creator profile.
   Try inserting a post above the card while away, then hold a video request
   several cards above it on return. A reachable card should appear without
   waiting for that video. Release the video and check that the card stays in
   place. Compare the card's position, not the document's scroll offset.
4. Scroll manually while the page is reloading. Finishing a media request or
   finishing layout correction must not pull the page back.

## Authorized media HTTP responses

Use the Node media tests and local Worker rehearsal.
Full GETs must return `200`, the complete body/length and no `Content-Range`,
even when R2 supplies full-object offset/length or suffix metadata. Explicit
offset, suffix and whole-file ranges retain `206` with matching bytes and
`Content-Range`. HEAD remains bodyless, full-length and `200`; Hidden and unknown
denials remain identical opaque `404`/`no-store` responses before any R2 read.
ETag and private cache revalidation policy must remain unchanged.

After an approved Worker rollout, repeat full GET, HEAD, prefix/offset/suffix
and whole-file range checks against existing ready Public image/video objects.
Compare response bytes and declared lengths, and check signed-out Hidden/unknown
denials without publishing or modifying content. Include HEAD with a Range header:
it must still return a bodyless, full-length `200`. Keep real media keys, URLs and
response bodies out of public verification logs. These read-only HTTP checks do
not certify OAuth, physical-device/player behavior or publication.
