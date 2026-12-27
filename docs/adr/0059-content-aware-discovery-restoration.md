# Content-aware discovery restoration

React Router can finish navigation before Convex subscriptions return or media
gets its dimensions. Save the outgoing position by history-entry key, not URL:
two visits to the same feed can have different reading positions.

A document offset alone points at the wrong post when the list changes above
the reader. Remember a visible card and its viewport offset alongside the page
offset and loaded item counts. On return, find the card in freshly authorized
results. Rebuilding the feed or a profile can fetch up to 20 posts per request
rather than waiting for a round trip per five posts. This leaves the live first
page, ordinary scrolling and Search page sizes unchanged. If new posts pushed
the target past the previous depth, try up to three more pages, not an unbounded
scan for a possibly deleted post. Fall back to the page offset if necessary.
Never retain post content for restoration: visibility can change while the
viewer is away.

The first page can render well before the saved card. Keep the returning list
measurable but out of view and out of the interaction order until positioned;
show restoration feedback instead of a working feed at the wrong offset. This
avoids keeping a second, possibly stale, feed mounted behind the detail page.

Position the card without waiting for unrelated media, then briefly correct for
layout changes above it. Keep at most 100 positions in memory. User input stops
restoration; a ten-second deadline bounds the whole attempt. The final offset
may be clamped if the authorized feed has become shorter.

This replaces the one-shot router restoration, not the router's navigation or
leave guards. Positions are intentionally not persisted across document reloads.
