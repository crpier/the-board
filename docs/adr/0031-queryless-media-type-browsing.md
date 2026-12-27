# ADR 0031 - Queryless Media-Type Browsing

Date: 2026-08-12
Status: accepted
Supersedes: ADR 0010's decision to defer standalone media-type browsing

## Context

ADR 0010 deliberately made media type a refinement of non-empty relevance
search. That kept the first search implementation small, but produced a dead
end: the visible Image, GIF, and Video controls were disabled until someone
invented unrelated query text. A shared `/search?type=video` URL could even show
a selected, disabled filter and no content.

Media type is meaningful discovery intent by itself. Convex full-text search
still cannot run without text, so this requires a bounded recency path rather
than an empty search-index query.

## Decision

The search page has two discovery modes:

- Non-empty `q` keeps the existing relevance search. `type` optionally refines
  meme and matching-creator results.
- A valid `type` without `q` browses visible memes of that media type newest
  first. Creator results remain text-search-only.

All three media controls are always actionable. The URL remains authoritative:
`/search?type=image`, `/search?type=gif`, and `/search?type=video` are complete,
shareable browse views, and clearing query text while a type remains selected
transitions directly from relevance results to that browse view.

`listPublicMemes` accepts an optional `mediaType` and uses dedicated covering
indexes for the filtered path. It preserves the normal public-feed visibility
matrix: every result is public and ready; guests additionally require a safe
completed Meme Index, while signed-in users (including admins) may see public
unindexed and Safety-Flagged posts. Admin status does not widen visibility.
Pages remain cursor-paginated and newest-first.

## Rollout review

This is an additive query/index rollout with no persisted-field or write
semantic change.

- Existing and new meme rows already carry required `mediaType`, `visibility`,
  and `status`; `safetyVerdict` remains optional. Convex builds the two added
  indexes for existing rows, so no backfill or migration is needed.
- Sibling readers are unchanged when `mediaType` is omitted. Relevance search,
  profile, random, detail, and creator search retain their existing indexes and
  visibility rules. Meme create/import/index/edit writers need no changes.
- Guest, signed-in user, and admin boundaries are covered on the new filtered
  path, including private, non-ready, unindexed, and Safety-Flagged rows.
- Each page performs one bounded index-backed subscription/read plus the same
  per-page view-model hydration as the homepage feed. The change adds no writes,
  aggregates, contention, scans, or unbounded subscriptions.
- Deploy backend before frontend. During rollout, old clients omit the optional
  argument and behave unchanged; the new frontend can then call the new path.
  Rollback is frontend-first, after which the additive backend indexes and
  argument may be removed in a later deployment.

## Consequences

Discovery now has a clear mode boundary: relevance when text exists, recency
when only media type exists. The extra two indexes are justified by making a
visible primary control useful without sacrificing bounded reads or visibility
safety.
