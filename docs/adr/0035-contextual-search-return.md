# ADR 0035 - Contextual Return to Search Results

Date: 2026-08-13
Status: accepted

## Context

Search state already lived in the `q` and `type` URL parameters, but result links
lost that context. A meme detail or creator profile offered no route back to its
results, and the global Search link opened an empty search. Users had to rely on
browser controls or reconstruct the query.

Caching complete search result view-models to restore an infinite-scroll list is
unsafe unless the cache is scoped to the current authenticated identity and
visibility context. Authentication may change while a detail page is open, and
replaying cards selected for the prior viewer could briefly disclose stale
private or Safety-Flagged content before new subscriptions resolve.

## Decision

Every meme-detail and creator-profile destination rendered by Search carries a
validated `returnTo` value containing only the active local `/search` `q` and
`type` parameters. The destination shows a visible “Back to results” action.

Search result links also pass the same return URL in router history state. When
that state is present, the action traverses back one history entry instead of
creating a fresh Search entry. This retains normal browser/router history and
scroll-restoration behavior. After a refresh or when a result was opened in a
new tab, where the originating history entry is unavailable, the action falls
back to the encoded Search URL and reconstructs the query and filter.

Return destinations are accepted only for local `/search` URLs with supported
parameters and media types, preventing the parameter from becoming an open
redirect. The app does **not** cache backend result entities, cursors, or pages;
Search always renders the current viewer's live Convex subscriptions.

## Consequences

- Meme details and profiles reached from Search have an obvious contextual exit.
- Same-tab return uses history, preserving the route's query, filter, and normal
  scroll position when the router/browser can restore it.
- Refresh/new-tab fallback preserves query and filter but starts from a fresh,
  currently authorized result subscription and position.
- Canonical result entities and backend visibility remain unchanged; context is
  navigation-only.
- No backend reads, writes, schema, indexes, persisted semantics, authorization,
  visibility, subscriptions, migration, deployment ordering, or rollback plan
  changes. Frontend rollback removes the contextual links.

## Rejected alternative

- **Cache the latest result pages and scroll offset in module memory:** rejected
  because query/type alone do not identify the viewer or visibility context.
  Replaying those backend view-models across sign-in or sign-out can render data
  selected for the prior viewer. Identity-scoped revalidation could revisit
  exact deep-position restoration later.
