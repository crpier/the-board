# ADR 0026 - Read-Time Search Match Context

Date: 2026-08-12
Status: accepted

## Context

The relevance index searches one denormalized `searchText` document containing a
meme's title, user Tags, AI Tags, OCR text, description, and transcript (ADRs
0010 and 0022). Convex returns ranked rows but does not return which source field
matched. Result cards therefore looked irrelevant whenever the hit existed only
in indexed content that was visible on the detail page.

Returning the whole Meme Index with every result would reveal more data than the
card needs and make result pages unnecessarily heavy. Highlighting the query
against only the already-visible title and Tags would leave the original problem
unsolved.

## Decision

`searchMemes` returns a search-specific view-model: the ordinary feed card fields
plus one `searchMatch` value with a source label, bounded excerpt, and the text
segments to highlight.

Match context is resolved at read time against the same structured sources used
to build `searchText`, in this order when match strength is equal: title, user
Tag, AI Tag, OCR text, description, then transcript. Exact phrase and term
matches win; a nearby prefix or typo-tolerant word can explain fuzzy full-text
hits. Long text is clipped around the match to 180 characters. A legacy or stale
aggregate can fall back to a labeled `Indexed content` excerpt, so every returned
result remains explainable without claiming a more specific source.

The client renders the context inside the result card with semantic `<mark>`
highlighting. Non-search cards continue to use the smaller `FeedMeme` shape and
show no match panel.

## Consequences

- Users can judge relevance without opening each detail page.
- The full aggregate `searchText` and full Meme Index remain private read-model
  plumbing; search returns only the selected bounded excerpt.
- Search hydration reads completed index content for each result. This reuses the
  existing indexed lookup already needed for AI Tags and processing state, so it
  does not add another per-result index read.
- Match provenance is an explanation of the indexed hit, not a second ranking
  system; Convex remains authoritative for result inclusion and ordering.
