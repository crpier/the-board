# ADR 0030 - First-Party Brand Fonts

Date: 2026-08-12
Status: accepted

## Context

The Board's identity uses Inter for display text and Space Mono for the primary
interface. Loading both through Google Fonts made typography, layout, and a
privacy-conscious visitor's experience depend on a third party. Content blockers
and restrictive networks could silently replace both families with generic
fallbacks.

The production frontend already ships immutable static assets through the app's
Cloudflare Worker, so it does not need a separate font origin.

## Decision

Bundle the used Latin weights of Inter and Space Mono with the frontend through
Fontsource. Vite emits the font files alongside the app assets, and every route
loads them from The Board's own origin.

Keep explicit Arial and Courier New system fallbacks for unsupported scripts or
a failed first-party asset request. Use `font-display: swap`, as supplied by
Fontsource, so text remains readable while the local font loads.

The separate Anton font used by the meme creator remains bundled through the
same mechanism.

## Consequences

- Third-party asset blocking no longer changes The Board's primary typography.
- Font requests inherit the app origin's availability, privacy, caching, and
  deployment lifecycle.
- Font binaries increase the static deployment artifact, limited to the six
  weights the interface uses.
- Scripts outside the bundled Latin subset intentionally use the system
  fallbacks rather than triggering another network dependency.
