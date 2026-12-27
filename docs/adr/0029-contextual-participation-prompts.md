# ADR 0029 - Contextual Participation Prompts

> Voting and vote-based ranking are retired by [ADR 0065](0065-retire-voting.md).
> The remaining decisions below retain their original scope.

Date: 2026-08-12
Status: accepted

## Context

Guests can browse the feed, meme detail pages, and creator profiles, but voting
and posting require authentication. The interface previously exposed only a
generic navigation “Sign in” button and tooltip text on disabled voting
controls. Posting had no guest-facing affordance, and reaction benefits were
visible only on hover, so new visitors could not readily discover how to
participate.

A large promotional interruption would undermine the browse-first experience.
Prompts also need to remain useful on every content surface rather than relying
on homepage-only explanation.

## Decision

Keep guest browsing uninterrupted while making the two immediate participation
paths explicit and actionable:

- Every meme card keeps its disabled vote controls and aggregate counts, then
  shows a visible “Sign in to react” action beside them. Each control's
  accessible name identifies its direction and live count and, for guests, the
  sign-in requirement; `aria-pressed` and `aria-disabled` expose its state.
- The global signed-out navigation replaces generic “Sign in” with the primary
  action “Sign in to post.”
- Both contextual actions start the existing sign-in flow directly.

Because meme cards and the global navigation are shared, the prompts apply to
the feed, meme detail, creator profiles, search results, and empty-content
screens without separate page-specific banners.

## Consequences

- Guests can understand and enter the reaction or posting path where each intent
  arises.
- The feed remains browse-first; there is no modal, blocking interstitial, or
  repeated promotional panel.
- “Sign in to react” repeats on a page with several cards, trading some visual
  repetition for local clarity and consistent access on every card.
- Signed-in controls and navigation remain unchanged.
