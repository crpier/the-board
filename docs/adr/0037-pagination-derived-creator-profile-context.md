# ADR 0037 - Pagination-Derived Creator Profile Context

Date: 2026-08-13
Status: accepted

## Context

Creator profiles were only a display name above the same card feed available
elsewhere. Following an attribution or People result therefore added almost no
identity or activity context. The auth-managed user row already contains an
avatar and creation time, while the authorized profile feed already knows which
posts the current viewer may see.

An exact persisted post counter would add aggregate ownership to every meme
lifecycle, visibility, moderation, and indexing-safety write. That coordination
and migration cost is unnecessary for a compact discovery cue.

## Decision

The public profile view-model exposes only the creator's current display name,
auth-provider avatar URL (or `null`), user-row creation time, profile URL, and
whether the viewer owns the profile. It never exposes email or other auth
fields. Profile and People-search cards use the same avatar with an initial
fallback, preserving identity between discovery surfaces.

The profile header shows the creator month, posts currently visible to the
viewer, and the latest visible post date. Activity derives from the existing
cursor-paginated profile subscription: the count is exact when the final page is
loaded and a truthful lower bound such as `5+ posts visible` while more pages
remain. It updates as pages load. Originally the latest date came from the first
newest-first visible row; ADR 0038 supersedes that detail with one bounded,
authorized newest-row read so the date remains true in Top mode. Owners receive
an Edit profile link; profile fields
remain managed by the existing settings and auth-provider flows.

This deliberately describes the viewer's authorized result set, not a global
publication total. Guests therefore count only public, ready, indexed-safe
posts; signed-in visitors count public, ready posts; owners also count their own
private, ready posts.

## Rollout review

- At this decision's introduction, the user and meme schemas, persisted meaning,
  indexes, writers, aggregates, visibility rules, and selection queries did not
  change. Existing rows required no migration or backfill. ADR 0038 documents
  the later additive Top indexes and bounded latest-date selection.
- `getProfile` and creator search add avatar/creation presentation fields from
  user rows they already read; no additional database read, write,
  subscription, or contention cost is introduced.
- Guest, authenticated visitor, owner, and admin boundaries remain in
  `listProfileMemes`; activity is computed only from that authorized payload.
  The private-dogfood gate still runs before profile data is returned.
- Mixed deployments are safe because the backend is deployed before the
  frontend. Old clients ignore additive return fields. Rollback removes the
  presentation and additive fields without touching stored data.

## Consequences

Creator destinations establish identity and recent activity immediately without
adding a social graph, biography model, or drift-prone counter. Large profiles
show a lower bound until their existing feed pagination reaches the end rather
than paying an unbounded read or cross-cutting aggregate write cost.
