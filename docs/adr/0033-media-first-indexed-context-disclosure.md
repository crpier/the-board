# ADR 0033 - Media-First Cards with Detail-Only Indexed Context

Date: 2026-08-13
Status: accepted

## Context

ADR 0032 made generated scene descriptions and video transcripts visible on every
card while also using them for accessible media names. Cards already showed AI
Tags, and the detail page then repeated descriptions, OCR, transcripts, and AI
Tags in its Meme Index panel. Generated metadata consequently displaced the media
and authored context on feed and profile cards. Search results repeated a full
media description before the bounded excerpt that actually explained the match.

The accessibility value of index-derived media names does not require presenting
the same generated text as visible card chrome. Search still needs a focused
explanation of why each result matched, and viewers and owners still need access
to the complete index on the canonical detail page.

## Decision

Keep browsing cards media-first:

- Feed, profile, matching-creator, and media-type browse cards visibly show the
  authored title, user Tags, attribution, and interactions, but not generated
  descriptions, AI Tags, or transcripts.
- Content-search cards use the same presentation and add only their labeled,
  bounded match excerpt. When index content caused the match, that excerpt is the
  only visible generated copy on the card.
- Continue using the bounded index-derived description for image/GIF alternative
  text and linked-media/video accessible names. Unindexed media keeps its title
  fallback.
- Present the complete description, OCR, transcript, AI Tags, Safety Flag, and
  provenance once on the canonical detail page in an **Indexed context** section.
  Keep that section collapsed by default. Owner correction controls live inside
  the expanded section.

This supersedes ADR 0032's decisions to visibly render the summary and expose a
card-level transcript disclosure. It also narrows the earlier rule that AI Tags
are visible and clickable on every card; they remain searchable and are clickable
inside the detail disclosure.

## Consequences

- Browsing prioritizes media and human-authored context without reducing
  assistive media naming.
- Search relevance remains inspectable without unrelated generated metadata
  competing with the match excerpt.
- Full indexed content has one visible home instead of being duplicated between
  a detail card and its index panel.
- Video transcripts require opening the canonical detail page, where they are
  disclosed with the rest of the index rather than independently on every card.
- This is presentation-only. Persisted rows, search documents, authorization,
  visibility, query selection, subscriptions, and write paths are unchanged; no
  migration or coordinated backend rollout is required.

## Alternatives considered

- **Keep descriptions visible but collapse each card:** rejected because generated
  controls would still add repeated chrome to every browsing surface.
- **Hide descriptions only in search:** rejected because feed and profile cards
  had the same media-priority problem, and detail would still duplicate metadata.
- **Remove index-derived accessible names:** rejected because visual simplicity
  should not make linked media or playback less understandable to assistive
  technology.
- **Remove generated context entirely:** rejected because viewers need to inspect
  search inputs and owners need to correct them.
