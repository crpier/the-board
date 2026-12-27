# ADR 0036 - Contextual Return Across Discovery

Date: 2026-08-13
Status: accepted
Extends: ADR 0035

## Context

ADR 0035 preserved Search state when someone opened a meme detail or creator
profile. The same post opened from the homepage or a profile still lost its
origin. This was especially disorienting for URL-backed homepage media filters:
a visitor opening a video from `/?type=video` reached the canonical detail page
without an obvious way to restore that filtered feed.

Profiles also form a discovery path of their own. A detail opened from a profile
should return to that profile, while a profile originally opened from Search or
a feed should retain its own parent return action.

## Decision

Generalize the Search-only return context into a contextual discovery return.
Meme cards on the homepage, Search, and profiles add a validated local
`returnTo` destination to detail and author-profile links and mirror it in router
history state.

The detail page labels the action for its origin:

- `Back to latest posts` for the unfiltered homepage feed;
- `Back to images`, `Back to GIFs`, or `Back to videos` for a filtered homepage
  feed;
- `Back to results` for Search; and
- `Back to profile` for a creator profile.

Same-tab return traverses browser history to preserve normal router scroll
restoration. Refresh and new-tab fallback use the encoded URL. A profile return
URL may carry one validated feed or Search parent, allowing a detail to return
to the profile and then back to the discovery surface. Profile nesting is not
recursive.

Only local homepage, Search, and single-segment profile routes are accepted.
Each route has an explicit query-parameter allowlist; media types are validated,
external origins and fragments are rejected, and a profile's optional parent is
validated independently. No result entities, pages, cursors, or authorization
state are cached.

## Rollout review

This is frontend-only navigation state.

- No persisted data, schema, indexes, writers, aggregates, authorization,
  visibility rules, backend reads, subscriptions, or reactive hot paths change.
- Existing rows and clients need no migration or backfill.
- Guest, authenticated-user, owner, and admin content boundaries remain in the
  existing Convex queries; return URLs contain route state only and every
  restored surface creates its normal live subscriptions for the current
  viewer.
- Rollback is a frontend deployment removing the additional card context and
  restoring the Search-only action. No backend deployment ordering is required.

## Consequences

Visitors retain orientation across the normal feed → detail, feed → profile →
detail, and Search → profile → detail paths. Contextual URLs remain shareable
without making stale discovery data a client-side disclosure risk.
