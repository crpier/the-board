# ADR 0032 - Index-Derived Accessibility on Every Meme Card

Date: 2026-08-13
Status: accepted (visible card summary and transcript disclosure superseded by ADR 0033)

## Context

Card titles and Tags do not describe the media itself. Image/GIF links were named
only from the optional authored title, and native video playback had no explicit
accessible name. The richer scene description, OCR, and video transcript in a
completed Meme Index were available only after navigating to detail.

Returning every complete transcript in every reactive feed page would fix access
at the cost of making the hottest browse payload scale with transcript length.

## Decision

Add two presentation fields to the shared feed view-model:

- `mediaDescription`, an optional whitespace-normalized summary of the completed
  index description and OCR, capped at 320 characters while reserving room for
  both sources; and
- `hasTranscript`, indicating that a video has a non-empty transcript without
  returning that transcript in the feed payload.

Every `MemeCard` uses the summary for image/GIF alternative text, the linked
media name, and the video player's explicit accessible name. It also presents
the summary visibly. Videos with transcripts expose a card-level disclosure.
Opening it activates the existing authorized `getMeme` query and presents the
full transcript in place; no navigation is required.

Cards without a completed index keep the authored title or “Untitled meme” as
the media-name fallback. Transcript loading inherits `getMeme`'s guest,
authenticated-user, owner, and visibility rules rather than defining another
authorization path.

This supersedes ADR 0024's decision that completed index content adds nothing to
feed/profile/search card payloads. Full index content and provenance remain
detail-only; only the bounded accessibility summary and transcript-presence bit
join the shared card shape.

## Consequences

- Feed, profile, content-search, and creator-search cards share the same media
  meaning because all resolve through `toFeedMeme`.
- Existing and unindexed rows need no migration or backfill. A completed index
  immediately supplies the fields; missing/pending/failed indexes use the safe
  title fallback.
- Card queries already read one `memeIndexes` row for AI Tags. This adds no
  database read and at most 320 response characters plus one boolean per card.
- Expanding a transcript creates one reactive detail read for that card. Each
  read uses indexed/single-document lookups and returns one existing Meme Index;
  unopened cards never carry full transcript payloads.
- Owner index corrections update card descriptions and transcript availability
  reactively through the existing index dependency.

## Alternatives considered

- **Use authored titles as alt text:** rejected because titles are optional and
  commonly describe a reaction or joke, not the visual or spoken content.
- **Return full index content on every card:** rejected because OCR and
  transcripts can be large and would amplify every feed subscription.
- **Link only to detail for transcripts:** rejected because it preserves the
  extra-navigation barrier reported in the issue.
- **Generate caption tracks:** deferred because indexed transcripts have no
  timing data required for valid WebVTT captions; an in-card transcript remains
  truthful and useful without inventing synchronization.
