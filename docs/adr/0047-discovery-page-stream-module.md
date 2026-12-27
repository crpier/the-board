# ADR 0047 - Discovery Page Stream Module

Date: 2026-08-26
Status: accepted

## Context

Home, Search, and Profile each accumulated paginated discovery reads in route
code. The details varied by route, but the same invariants repeated: apply a
reactive first page, append pages by cursor, reset when URL-derived identity
changes, ignore stale first pages, discard in-flight pages that resolve for an
old identity, and gate `IntersectionObserver` loading.

Two product paths also need different first-page reconciliation. Newest-style
streams keep appended pages behind a fresh first page after de-duping; mutable
Top-ranked/profile streams replace accumulated pages when the first page is the
authoritative current order.

## Decision

Create a Solid-specific `useDiscoveryPageStream` module in `src/lib`. Routes act
as adapters: they provide the stream identity, active first-page read, append
read, first-page reconciliation mode, and any auto-load gating. The module owns
page-stream mechanics only.

Routes continue to own URL parsing, query argument construction, loading/error
copy, empty states, Search creator-row hiding, deletion actions, and card
rendering.

## Rollout review

- No product behavior changes.
- Home, Search, and Profile keep their existing page size, URL semantics,
  loading states, empty states, and return destinations.
- Search keeps creator-result hiding outside the stream because that is Search
  presentation logic, not page-stream mechanics.
- Home Top and Profile keep replacement semantics for reactive first-page
  updates; Home Newest and Search keep prepend-and-dedupe semantics.

## Consequences

Pagination race handling and sentinel loading now have locality in one module.
The module interface is the main test surface for cursor append, identity reset,
late-page discard, first-page reconciliation, and sentinel-triggered loading.
Route tests can stay focused on route-specific UI and URL behavior.
