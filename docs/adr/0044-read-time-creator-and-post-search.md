# ADR 0044 - Read-Time Creator and Post Search

Date: 2026-08-13
Status: accepted

Supersedes ADR 0040's final-clause candidate selection for meme post search;
People search keeps that narrower strategy.

## Context

Search evaluated the full query independently in two buckets: creator names for
People and searchable meme content for Content matches. A post could therefore
match `Ada` by its live attribution and `reviewed` by its title while `Ada
reviewed` matched neither bucket. This made adding a known fact erase the result.

Copying creator names into every meme's `searchText` would make profile renames a
fan-out write and temporarily disagree with the live attribution shown on cards.
It would also require a backfill and duplicate identity state.

## Decision

Post search treats the live creator display name and the meme's existing
searchable sources as one read-time matching scope. Every meaningful unquoted
term may match any of those sources; quoted phrases must still occur contiguously
within one source.

The persisted full-text index remains content-only. To find candidates when the
content term can appear anywhere in the query, Convex searches `searchText` with
all meaningful clauses using its any-term behavior. The query then resolves each
candidate's current creator name and applies the existing full-query AND/phrase
matcher across creator name, title, user Tags, AI Tags, OCR, description, and
transcript. The card's normal live attribution and bounded content excerpt show
why the post is relevant without exposing a synthetic combined search document.

Pure creator-name searches retain the People section and its latest-post
previews. Creator names are never written onto memes, and profile rename behavior
remains immediate.

## Rollout and operational review

- This changes no schema, persisted meaning, index definition, aggregate,
  mutation, or backfill. Old and new rows therefore coexist unchanged.
- Meme metadata, Meme Index, profile rename, feed, profile, detail, random, and
  People-search readers and writers remain unchanged. Rollback is a code revert.
- The existing search-index filters still enforce `public` + `ready`, media type,
  and the guest-only safe verdict before hydration. Combined-search tests cover
  guest, signed-in user, and admin boundaries plus private, lifecycle, unindexed,
  and Safety-Flagged rows. Admins receive no visibility widening.
- Each request still paginates one indexed candidate page. Every candidate now
  needs one current-author point read in addition to its existing Meme Index
  lookup because rejected rows also need creator matching. Searching all clauses
  can produce more rejected candidates than the former final-clause stream, so
  the existing empty-batch `Continue searching` interaction keeps additional
  pages explicit and user-driven. The app targets five candidates per page;
  Convex pagination may split or exceed that target, while platform transaction
  limits remain the hard per-request ceiling.
- No write contention or subscription fan-out is added. The reactive search
  subscription changes only when its existing query arguments or relevant meme,
  index, author, or authorization rows change.

## Consequences

- `Ada reviewed` and `reviewed Ada` can return Ada's reviewed post.
- Adding a creator term narrows content results instead of hiding a known match.
- Profile renames affect combined search immediately without rewriting memes.
- Relevance candidate ranking remains content-index-driven; live creator identity
  participates in qualification, not persisted full-text ranking.
- A combined query can yield an empty intermediate page while later candidates
  remain, preserving ADR 0040's cursor and progress behavior.
