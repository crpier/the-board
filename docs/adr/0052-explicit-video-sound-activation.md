# ADR 0052 - Explicit video sound activation

Date: 2026-08-28
Status: accepted

## Context

Browsers generally reject audible autoplay until the viewer acts on the page.
They do not expose a standard permission prompt that an app can request. The
player therefore muted every in-view autoplay attempt, even when its remembered
volume was above zero. Its controls did not explain that state, and activating
one video did not affect later videos.

## Decision

Every video starts autoplay muted and has a visible sound button. Clicking Play,
Turn sound on, or a nonzero volume explicitly enables sound for the current
client-side browsing session. Later in-view videos attempt audible autoplay at
the viewer's remembered volume.

Sound activation stays in memory rather than local storage. A browser's autoplay
allowance may disappear on reload, so a persisted value would claim permission
that the app does not have. Volume remains persisted independently.

If a later video rejects audible autoplay, the player retries muted and returns
the session to the sound-off state. The viewer can activate sound again on that
media element. Muted fallback matters more than preserving a sound preference
that the browser will not honor.

## Consequences

- Autoplay remains reliable without hiding why audio is absent.
- One explicit action normally enables later videos during SPA navigation.
- Reloading the app requires another sound action unless the browser independently
  permits audible autoplay.
- Browsers that grant playback per media element may require another action on a
  later video.
- No browser or media permission request is added because no standard request API
  exists for autoplay audio.

## Refinement: exclusive web playback ownership (2026-10-24)

A shared sound preference must not make multiple nearby players audible at once.
Web autoplay now chooses one eligible player (at least 60% intersection), normally
nearest the viewport centre. Keyboard feed navigation gives the selected card
priority until the scroll position changes; selecting an image suppresses nearby
videos. Explicit Play claims ownership without a duplicate autoplay attempt.
Losers pause before the winner starts, retaining the existing stale-play and
muted-fallback safeguards. Merely increasing the intersection threshold was
rejected: two short videos can both be substantially visible at the same time.

M activates the existing sound button synchronously in its keyboard gesture,
with the same session preference, paused-state preservation and normal browser
autoplay restrictions as pointer activation. It targets the current detail card,
an explicitly selected feed card, or (only without a selected card) the actually
playing feed video. Action shortcuts share the same explicit card selection as
autoplay; destructive/edit/report shortcuts never inherit an implicit autoplay
target. This prevents proximity or stale focus from authorizing an action on the
wrong post after scrolling.
