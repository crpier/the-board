# ADR 0034 - Homepage Media Feed Filters

> Voting and vote-based ranking are retired by [ADR 0065](0065-retire-voting.md).
> The remaining decisions below retain their original scope.

Date: 2026-08-13
Status: accepted

## Context

The homepage showed an unlabeled mixed-media feed. Visitors could browse newest
images, GIFs, or videos only after navigating to Search and discovering its
media controls. ADR 0031 established queryless media-type browsing and the
bounded backend path, but left that useful capability hidden from the primary
browsing surface.

## Decision

Label the homepage feed “Latest memes” with its “Newest first” ordering, and
place All, Images, GIFs, and Videos filters above its cards.

The selected type is represented by the homepage `type` query parameter. This
makes `/`, `/?type=image`, `/?type=gif`, and `/?type=video` complete, shareable
feed views. Invalid or absent values select All. Switching filters clears
locally accumulated pages before subscribing to the selected first page, and
subsequent pagination carries the same type. A late response from a previously
selected type is discarded.

The homepage reuses `listPublicMemes`'s optional `mediaType` argument and the
index-backed behavior established by ADR 0031. Search retains the same controls
because it also supports relevance queries and creator discovery; the homepage
controls remove the navigation detour for ordinary recency browsing.

An empty unfiltered feed keeps the board-wide empty message. An empty filtered
feed instead names the selected media type, explains that other media may still
be available, and places a “Show all posts” action in the empty state. The action
clears the URL filter and returns to the complete feed.

## Rollout review

This is a frontend-only reuse of an existing additive backend API.

- No persisted fields, schemas, indexes, writers, aggregates, authorization, or
  visibility semantics change; no migration or backfill is required.
- The mixed feed still omits `mediaType`. Filtered first and subsequent pages
  pass the same optional value to the existing bounded query.
- Existing rows coexist without conversion because every meme already has a
  media type and ADR 0031's covering indexes are deployed.
- Guest, authenticated-user, owner, and admin boundaries remain enforced by
  `listPublicMemes`; the frontend neither broadens nor post-filters results.
- Each active view has one first-page reactive subscription and bounded cursor
  reads on demand. Filter changes replace that subscription and clear stale
  accumulated pages. There are no writes, additional database reads per card,
  or contention changes.
- Rollback is a frontend deployment restoring the unfiltered homepage. The
  existing backend argument and indexes remain in use by Search.

## Consequences

- Visitors can understand the feed's ordering and browse a medium directly from
  the homepage.
- Filtered feed URLs can be bookmarked and shared.
- A zero-result media filter no longer implies that the entire board is empty,
  and recovery does not depend on inferring that the All filter is actionable.
- Search remains the destination for text relevance and creator discovery, not
  a required detour for basic media browsing.
