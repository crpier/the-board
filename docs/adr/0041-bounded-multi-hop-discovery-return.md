# ADR 0041 - Bounded Multi-Hop Discovery Return

Date: 2026-08-13
Status: accepted
Extends: ADR 0036

## Context

Contextual return URLs preserved a Search or feed origin when a visitor opened a
post or creator profile. They did not preserve both levels when the visitor
opened a creator from a post. The profile link used the original discovery
surface as its return target, skipping the post; after opening a profile post,
the original Search journey was no longer reversible.

## Decision

A creator link on a meme detail page uses that canonical meme URL as its
immediate `returnTo`. The meme URL retains its already validated Search or feed
parent. Router history state mirrors the same immediate parent, so same-tab
returns restore history and scroll position one hop at a time. Encoded URLs
reconstruct the same path after refresh or a new-tab open.

The return validator accepts this bounded route shape:

- a meme may have one validated Search or homepage-feed parent;
- a profile may have one validated meme parent, including that meme's optional
  Search or feed parent; and
- no meme parent may itself be a profile, preventing recursive cycles or
  unbounded URL growth.

A profile reached from a post shows `Back to post`. Opening a post from that
profile still shows `Back to profile`; returning again reaches the original post,
which continues to show its original discovery action.

## Rollout review

This changes frontend navigation only.

- No backend reads, writes, schema, indexes, persisted values, aggregate
  ownership, authorization, visibility, subscriptions, or reactive hot paths
  change.
- Existing and new clients require no migration or backfill.
- Every restored Search, feed, profile, and detail route creates its normal live,
  currently authorized Convex subscription; URLs carry route state, never result
  entities.
- Guest, authenticated-user, owner, and admin visibility boundaries remain in
  existing backend queries.
- Validation work is bounded by the fixed route shape and constant query
  allowlists. Rollback is a frontend deployment reverting creator-link context
  and the additional accepted route shape.

## Consequences

Creator exploration is reversible as Search/feed → post → profile → post, both
through browser history and through URL reconstruction. Return URLs remain local,
allowlisted, canonical, and bounded rather than becoming a general navigation
stack.
