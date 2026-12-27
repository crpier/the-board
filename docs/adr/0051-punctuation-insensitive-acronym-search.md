# ADR 0051 - Punctuation-Insensitive Acronym Search

Date: 2026-08-27
Status: accepted

## Context

Convex full-text search tokenizes `U.S.R` as separate one-letter terms, so an
ordinary `USR` query cannot retrieve it. Read-time matching alone cannot fix
this because the full-text index must first produce the meme or creator as a
candidate.

## Decision

Search documents retain their original text and append compact aliases for
dotted acronyms: `U.S.R` contributes the index-only term `usr`. Unquoted dotted
queries are compacted through the same rule, and read-time intent matching plus
result highlighting treat the dotted and compact spellings as equivalent.
Matching remains case-insensitive. Quoted clauses retain their existing exact,
contiguous semantics.

Every meme and creator-name write builds the aliases. Bounded, idempotent
rebuild mutations update existing `searchText` and `searchName` documents after
deployment while preserving the original display and relevance-excerpt text.

## Consequences

- `USR`, `usr`, and unquoted `U.S.R` find content or creator names containing
  `U.S.R`.
- Result cards highlight the original dotted spelling rather than exposing the
  appended index alias.
- Existing rows need one online, cursor-paginated search-document rebuild.
- No schema or search-index definition changes are required.
