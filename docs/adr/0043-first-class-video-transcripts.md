# ADR 0043 - First-Class Video Transcripts on Detail

Date: 2026-08-13
Status: accepted
Supersedes: ADR 0033's collapsed-detail treatment of video transcripts

## Context

Search can explain a video result with a highlighted transcript excerpt, but the
canonical detail page hid the full transcript inside the generic **Indexed
context** disclosure. Native video controls had no captions control. Opening a
result therefore removed the speech context that made it relevant and left
people who cannot hear the audio without an obvious playback aid.

The Meme Index stores plain transcript text, not timed cues. Producing a WebVTT
track from that text would invent synchronization and make native captions
misleading.

## Decision

Every video detail page presents a visible **Video transcript** region directly
below the post as a read-along playback aid. Completed transcripts render in
full. Pending indexes and completed indexes with no detected speech have distinct,
truthful fallback copy. Description, OCR, AI Tags, Safety Flag, and provenance
remain in the collapsed **Indexed context** disclosure; transcript editing remains
in its owner-only form.

A search card whose selected match source is `transcript` adds the bounded
`focus=transcript` marker to its detail URL. The existing validated Search return
URL remains the source of the query. Detail uses that query to highlight matching
literal terms or quoted phrases in the full transcript and identifies the handoff
as coming from Search. The navigation validator accepts only the literal
`focus=transcript` value and preserves it through the existing bounded
post/profile return journey.

Do not generate a caption track until indexing can provide reliable timed cues.
A truthful read-along transcript is preferable to untimed text presented as
synchronized captions.

## Rollout review

This is a frontend presentation and navigation change only.

- Backend reads, writes, schema, indexes, persisted values, aggregate ownership,
  authorization, visibility, and subscriptions are unchanged.
- Existing and new rows coexist without migration or backfill. Missing, pending,
  empty, and completed transcript states all render from the existing detail
  read-model.
- Guest, authenticated-user, owner, and admin visibility remains governed by the
  existing `getMeme` query. The URL carries only validated display context, never
  content or authorization state.
- Search, feed, profile, and detail still create their normal live subscriptions.
  Transcript text remains detail-only, so feed/search payload and subscription
  costs do not grow.
- Rollback is a frontend deployment reverting the transcript region and focused
  navigation marker.

## Consequences

Search-to-playback continuity is explicit and survives refresh or a new-tab open.
All video viewers can discover transcript availability without understanding Meme
Index metadata. Videos do not gain native captions until the underlying data can
support accurate synchronization.
