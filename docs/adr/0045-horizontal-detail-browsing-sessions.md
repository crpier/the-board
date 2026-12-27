# ADR 0045 - Horizontal Detail Browsing Sessions

Date: 2026-08-13
Status: accepted

## Context

Random previously opened one detail page and then stopped. Regular detail pages
also broke the browsing flow: continuing through memes required returning to a
feed, while the page's vertical axis was already needed for post metadata,
transcripts, and indexed context.

A live mobile prototype compared a visible next-page peek, an edge handle, and
persistent session chrome. Persistent chrome communicated the navigation model
most clearly. A full-bleed post made that detail experience feel like a viewer
rather than a feed card nested inside another page.

## Decision

Every meme detail page participates in a horizontal browsing session. A sticky
header identifies either the Latest/Top sequence or a Random session and exposes
Previous and Next buttons. Horizontal pointer gestures navigate only after they
win an axis lock; vertical gestures remain native scrolling, and gestures that
start on interactive controls do not navigate. Crossing 72 pixels commits a
move. Button controls provide the same behavior without requiring a gesture.

Regular Next uses a bounded index seek from the current public meme. It preserves
Newest/Top and media type for homepage and queryless media-browse origins. Other
origins and direct detail links continue through the Latest public sequence.
Top preserves its existing descending upvote order and newer-post tie-break.
Guest seeks use the same safe public partition as the guest feed.

Random starts a session through the existing global action. Every Next uses the
existing random index seek while excluding the current meme. Previous does not
run a reverse query: both modes retrace only pages already visited in this
session through browser history. Session depth lives in browser history state,
not the shareable URL, so a direct or new-tab load cannot claim a previous page
that does not exist.

After a detail resolves, the client selects its next meme immediately. It reads
that meme's authorized detail data into the Convex client cache and starts a
browser-native media preload: eager image decoding for images and GIFs, and an
`auto` preload request for video. The Next action reuses this prepared selection,
including the random seed's result, rather than repeating the selection query.

On mobile, the detail post removes horizontal gutters, all borders, and corner
radii. The sticky session header retains side gutters, and larger viewports retain
the existing constrained, rounded, bordered card.

## Rollout review

- Adds one read-only Convex query and no schema, index, write, or migration.
- The query reads the current meme and at most two indexed successor candidates.
- Each resolved detail now eagerly runs that bounded successor read plus one
  authorized detail read, and may transfer media the viewer never advances to.
  Browser video buffering remains browser-controlled despite `preload="auto"`.
- Existing detail and random authorization rules are unchanged. Private details
  can still be opened by their owner but have no public-sequence successor.
- Session state is transient browser history; URLs retain only random mode and
  validated discovery return context.
- Rollback removes the session wrapper/query and restores the ordinary detail
  card without changing persisted data.

## Consequences

Browsing can continue without sacrificing vertical detail content. Random now
feels like a session, and regular detail navigation follows scalable feed order
instead of fetching an arbitrary client-side page. Previous is intentionally a
visited-history operation rather than a promise that every direct detail URL has
a computable predecessor.
