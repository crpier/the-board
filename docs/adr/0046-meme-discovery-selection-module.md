# ADR 0046 - Meme Discovery Selection Module

Date: 2026-08-26
Status: accepted (viewer-selection rules superseded by ADR 0053)

## Context

Meme discovery rules had spread across several Convex read functions. Public feed
pages, horizontal detail continuation, creator profiles, latest-visible profile
metadata, and People search previews each re-stated the same viewer partitions:
guests see only public, ready, safe-indexed memes; signed-in visitors see public,
ready memes; profile owners also see their own private, ready memes.

Top ordering and media-type refinement added more repeated branch selection. That
made every new discovery path re-learn index names, viewer visibility, Safety
Flag gating, and tie-break semantics.

## Decision

Create a `memeDiscovery` module that owns Meme discovery selection. Registered
Convex queries remain the external interface for clients, but their handlers now
act as adapters: they validate arguments, resolve the viewer, call
`memeDiscovery`, and hydrate the resulting meme documents into existing
view-models.

The module owns selection only. It returns meme documents or paginated meme
documents; feed-card hydration stays in `toFeedMeme`, preserving the existing
Feed meme view-model seam.

The module exposes named operations instead of one generic selector: public feed
page, next public meme, profile page, latest visible profile meme, and creator
preview memes. The implementation may share internals, but callers use the
operation matching their product path.

## Rollout review

- No schema, index, persisted meaning, write path, migration, or authorization
  rule changes.
- Existing public Convex function names, arguments, return shapes, subscriptions,
  pagination behavior, and view-model hydration remain unchanged.
- Guest, signed-in visitor, owner, and admin visibility behavior is preserved.
  Admins receive moderation affordances only after the same visibility selection
  as other signed-in viewers.
- Rollback is a code revert; no data rollback is needed.

## Consequences

Meme discovery selection has one implementation to audit when adding a new
browse path or changing visibility/order rules. Tests can keep using the public
Convex functions for adapter coverage while focused module tests can exercise
branch-heavy selection through a smaller seam.
