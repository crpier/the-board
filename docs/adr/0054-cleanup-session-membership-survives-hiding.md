# ADR 0054 - Cleanup Session Membership Survives Hiding

Date: 2026-08-28
Status: accepted

## Context

The cleanup pass originally treated current Public discovery eligibility as both
its admission rule and its navigation rule. Hiding the current meme therefore
removed it and advanced the session. That broke the stable-session model: a
moderator could not inspect the result, move away and back, or compare it with
neighboring memes after acting.

## Decision

Admission and navigation use separate rules. Sync admits Public ready memes. Once
an item is in an active pass, changing it to Hidden keeps it ready, navigable, and
at the same random-key position; the UI reloads that current item instead of
advancing. Deletion or another non-ready lifecycle makes the item unavailable and
advances without changing any other item's order.

An explicit reset defines a new review boundary. It preserves item random keys,
requeues memes that are Public and ready at reset time, marks memes already
Hidden or non-ready unavailable, clears reviewed metadata, and clears the shared
position. The reset is admin-only and bounded across pages.

## Consequences

Cleanup session membership is a durable review snapshot rather than a live copy
of guest discovery. Hiding is observable and reversible only through navigation,
not through visibility; deletion remains the only moderation action that removes
the current meme from the session.
