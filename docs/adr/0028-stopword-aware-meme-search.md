# ADR 0028 - Stopword-Aware Meme Search

Date: 2026-08-12
Status: accepted

## Context

Convex full-text search ranks documents that match any query term. That makes a
natural-language query such as “Hello from the live demo” admit a meme whose
only match is “the.” Common function words become increasingly noisy as the
board grows, even when the strongest result contains the full phrase.

Changing the stored search document would require rebuilding every meme while
leaving the same noisy query terms in play. Filtering ranked pages after reading
them would create short or empty pages and complicate cursor pagination.

## Decision

Before querying the meme full-text index, `searchMemes` tokenizes the query and
removes common English stopwords when at least one meaningful term remains.
Convex ranks those meaningful terms and continues to apply visibility, lifecycle,
safety, and media-type constraints inside the search index. A blank query
returns no meme results; a stopword-only query remains literal so an intentional
short title or Tag search still works.

The original query remains unchanged in the URL and is used to build each
result's match context. This preserves exact-phrase explanations and highlighting
while stopwords no longer decide which memes qualify. Creator-name search stays
literal because names are identifiers, not natural-language meme content.

## Consequences

- A result matching only “the,” “from,” or another common function word is no
  longer returned beside substantive matches.
- Queries containing meaningful terms still use Convex relevance ordering,
  prefix matching, pagination, and index-level access constraints unchanged.
- English titles remain discoverable through their meaningful words, while a
  standalone stopword remains available as a deliberate exact term.
- Query-time normalization needs no schema change, search-document rewrite, or
  production backfill.
