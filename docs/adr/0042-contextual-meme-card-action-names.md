# ADR 0042 - Contextual Meme Card Action Names

Date: 2026-08-13
Status: accepted

## Context

Search, profile, and feed pages render several `MemeCard` instances together.
Their repeated Share, Report, and timestamp controls exposed only generic names,
so assistive-technology users navigating by controls could not tell which post a
control affected without reconstructing the surrounding card.

## Decision

Keep the compact visible card chrome, but give each repeated control an
accessible name based on the post's visible identity:

- Share names include the authored title or `Untitled meme` fallback;
- Report names include that title plus the current author display name; and
- timestamp permalink names describe opening that title by that author and keep
  the visible relative time in the name.

Transient Share and Report states retain the same target context. The shared
`MemeCard` supplies these names, so feed, profile, search, matching-creator, and
detail surfaces cannot drift.

## Rollout review

This changes frontend accessible names only. There are no backend reads, writes,
schema or index changes, persisted semantics, authorization or visibility
changes, subscriptions, migrations, or backfills. Existing rows use their
current read-time title and author, with the existing untitled fallback.
Rollback is a frontend deployment reverting the labels.

## Consequences

Assistive-technology control lists distinguish actions belonging to different
posts while sighted users retain the same concise layout. Duplicate authored
identities may still sound alike, but labels now expose the same title, author,
and time context available visually instead of opaque generic actions.
