# ADR 0039 - Client-Side GIF Motion Controls

Date: 2026-08-13
Status: accepted

## Context

GIFs render through an HTML `img`, which autoplays and exposes no native playback
controls. That left motion-sensitive viewers unable to stop animation in feed,
profile, search, creator-result, or detail cards. Replacing uploaded GIFs with
video would require a media migration and would change the stored artifact.

## Decision

The shared `MemeCard` gives every GIF a visible Play GIF / Pause GIF control.
GIFs start frozen during server rendering and hydration. On mount, viewers who
do not prefer reduced motion get normal autoplay; viewers whose
`prefers-reduced-motion` setting is `reduce` keep the frozen presentation.

Pausing draws the GIF's current rendered frame to a canvas and hides the animated
image. Playing reveals the original image again. The canvas carries the same
index-derived accessible description as the image, while browse-card media keeps
its existing named detail link. The control's accessible name includes both the
action and meme title.

This is presentation-only. Original GIF bytes, media URLs, indexing, backend
view-models, authorization, and visibility rules do not change.

## Consequences

- Feed, profile, search, creator-result, and detail GIFs behave consistently
  because they all use `MemeCard`.
- Server-rendered markup never exposes motion before the browser can evaluate the
  media preference.
- Paused GIFs retain the currently displayed frame without decoding or rewriting
  media and without backend reads or writes.
- The hidden original image may continue advancing internally; the viewer sees a
  stable canvas, and playback resumes from the browser's then-current frame.
- A card owns its playback state. Reduced motion initializes every newly mounted
  card as paused, while viewers can explicitly play individual GIFs.

## Alternatives considered

- **Rely only on `prefers-reduced-motion`:** rejected because viewers need an
  explicit control regardless of operating-system settings.
- **Replace GIFs with videos:** rejected because it requires transcoding and a
  persisted-media migration for an accessibility presentation fix.
- **Show only the first frame:** rejected because it removes animation for every
  viewer rather than making motion optional.
