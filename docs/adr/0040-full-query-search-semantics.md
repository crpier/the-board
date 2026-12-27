# ADR 0040 - Full-Query Search Semantics

Date: 2026-08-13
Status: accepted

## Context

Convex full-text search returns a relevance-ranked union of documents matching
any query term. Consequently, `Autoloop banana` could return a meme containing
only `Autoloop`, and quotation marks were discarded as punctuation. The result
card explained the partial hit without revealing that the narrowing intent had
been ignored.

Post-filtering one paginated result page is safe only if clients preserve the
underlying cursor: a page may contain no full matches even though a later page
does. Exact phrases must also be checked against structured source fields, not
the joined `searchText`, because joining title, Tags, and Meme Index fields can
create a phrase that never existed in one source.

## Decision

Search parses one explicit intent shared by meme and People search:

- every meaningful unquoted term is required;
- common English stopwords remain ignored for meme natural-language searches,
  except when the query contains only stopwords;
- quoted clauses require a contiguous, case-insensitive phrase after whitespace
  normalization; and
- People search keeps every name term rather than applying English stopwords.

Convex still performs indexed visibility, lifecycle, safety, media-type, and
relevance selection. It searches on the final clause to produce a bounded,
relevance-ranked candidate stream, preserving prefix and typo tolerance for
unquoted input. Each candidate is then checked against bounded searchable
content before hydration.
Phrase checks use individual title, Tag, AI Tag, OCR, description, and transcript
sources, so field boundaries cannot manufacture a phrase.

Filtered pages retain Convex's cursor and completion metadata. An empty
intermediate page offers a `Continue searching` action instead of incorrectly
declaring the whole result set empty; this keeps database work user-driven and
bounded to one page per request. Search copy tells users that every word must
match and that quotes request an exact phrase.

## Consequences

- Adding a word narrows rather than broadens a query.
- Quotes have visible, predictable semantics across content and People results.
- Relevance order and all index-level access constraints remain authoritative.
- A page can be shorter than requested, including empty before `isDone`; cursor
  pagination remains bounded and correct, and the UI offers explicit progress.
- No schema, persisted row, search document, backfill, or write path changes.
