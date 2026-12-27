# ADR 0050 - Server-Derived Guest Access Status

Date: 2026-08-27
Status: accepted (Safety/index/private denial reasons superseded by ADR 0053)

## Context

A public meme is not necessarily available to signed-out visitors. Guest browsing also requires a completed Meme Index with a clear Safety Flag, so showing visibility alone would give signed-in reviewers and owners the wrong answer.

## Decision

Every Feed meme view-model includes a server-derived Guest access result. It states either that the meme is guest-visible or that a non-ready lifecycle, private visibility, an unavailable Meme Index, or a Safety Flag blocks guest access. Every Meme card renders this result for signed-in viewers, which covers feed, profile, search, detail, creator-preview, and admin cleanup views through one shared component. Signed-out viewers do not see the indicator because every meme their authorized queries return is already guest-visible.

## Consequences

The UI does not reconstruct guest policy from unrelated fields, and new card views inherit the indicator automatically. If guest access rules change, Convex must update the derived result alongside the authorization queries.
