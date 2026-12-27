# ADR 0055 - Navbar-Committed Structured Search

Date: 2026-08-28
Status: accepted

## Context

Search had its own reactive form. Typing changed the results URL after a debounce
and started subscriptions before the user committed an intent. The input could
express exact phrases, but not source-specific constraints. Moving search into a
crowded global nav also made a full query editor or a second results-page form
undesirable.

Autocomplete libraries were evaluated before choosing the interaction. Kobalte's
Solid-compatible Combobox provides a broad accessible selection module but adds a
large general-purpose dependency and models the whole input as one selected value.
Zag's Solid combobox is smaller and framework-compatible, but has the same
whole-value interface. CodeMirror's autocomplete module is designed for an editor,
not a single-line site search. Each option would still require custom token parsing,
replacement ranges, and query-language semantics.

## Decision

The global nav owns one native single-line input with an ARIA listbox. Typing is
local state. Enter alone navigates to a shareable `/search?q=` URL; the results
route reads committed state and has no duplicate query form. Suggestions are the
only network reads allowed before submission.

A shared pure parser defines a small `field:value` language. Bare terms and quoted
phrases retain existing semantics. The fields are `type`, `author`, `tag`, `title`,
`description`, `transcript`, and `ocr`; values containing spaces use double quotes.
Clauses and bare terms compose with AND semantics. `tag` is canonical-value exact,
`type` is index-filtered, and other fields retain the existing term, prefix, typo,
and quoted-phrase matching within their named source. Invalid syntax is explicit.

Static completions cover field names and media values. Bounded Convex queries add
registered-Tag prefixes and current display names for creators with at least one
post visible to the viewer. Completion replaces only the active token.

The persisted meme search document remains author-free. An author-only expression
uses existing People search and creator previews. An `author:` clause combined
with post text or another post field uses the content index for bounded candidates,
then joins and filters the live creator name. This preserves rename behavior and
avoids an unbounded fan-out or rewriting every authored meme.

## Consequences

Search starts only after an explicit user commit, and the same parser governs
client errors, route behavior, creator discovery, and backend content filtering.
The syntax is compact, URL-safe, and extensible without changing the results-route
interface.

Author-only results remain creator groups with bounded previews rather than a
single relevance-paginated stream of every authored post. Source filtering occurs
after Convex returns relevance-ranked candidates, so a page can still be short or
empty while a later cursor contains matches. The custom combobox behavior is small
and token-aware, but its keyboard and ARIA contract must remain covered by UI tests.
