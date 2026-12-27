# ADR 0024 - Owner-Correctable Meme Index Content

Date: 2026-08-09
Status: accepted (card payload constraint superseded by ADR 0032; Safety Flag access-gate rationale superseded by ADR 0053)

## Context

ADR 0022 treated the whole Meme Index as regenerable, system-owned data. The
canonical detail page did not expose OCR, description, or transcript even though
those values determined search results. Model/import mistakes were therefore
invisible and impossible for the person responsible for the meme to correct.

The Safety Flag is different from retrieval text: guests rely on it as a content
gate. Provider/model fields are provenance rather than content. Letting an owner
rewrite either would make the safety boundary or audit trail untrustworthy.

## Decision

Expose completed Meme Index content only on the canonical meme detail page. The
detail read-model includes OCR text, literal description, optional transcript,
AI Tags, Safety Flag, source kind, and provider/model. It excludes operational
and corpus internals such as local source paths, review notes, and ingest ids.

Let the meme owner correct OCR text, description, transcript, and AI Tags inline.
Keep these values in `memeIndexes`, separate from ordinary meme metadata. Patch
the index and rebuild the denormalized `memes.searchText` in one Convex mutation,
using the existing per-user edit rate limit. Record `contentEditedAt` so viewers
can distinguish untouched generated/imported content from an owner correction.
A later full index write clears that marker because it replaces the corrected
content.

Safety, source kind, and provider/model provenance are absent from the owner
mutation and remain read-only. Owner-corrected AI Tags stay in the visually
distinct indexed-tag channel, but count as user-origin evidence in the shared Tag
registry.

This supersedes ADR 0022 only where it says derived index values must not become
owner-correctable; storage separation and provider/indexing decisions remain.

## Consequences

- Search errors can be inspected and fixed without changing ordinary metadata.
- Detail reads expose useful index content without adding it to feed/profile/search
  card payloads.
- A corrected AI Tag is no longer purely machine-authored; its distinct styling
  identifies the indexed channel, while the owner-correction marker communicates
  the changed provenance.
- Owners cannot rewrite model-derived Safety metadata or forge model provenance.
- Re-indexing may replace owner corrections. There is no field-level history or
  merge behavior in this slice.

## Alternatives considered

- **Keep the Meme Index read-only:** rejected because visible search mistakes
  would still require operator/database intervention.
- **Copy corrections into ordinary meme metadata:** rejected because it would
  duplicate fields and blur which values build the search document.
- **Allow Safety Flag edits:** rejected to preserve the model-derived Safety
  metadata; ADR 0053 later made that metadata advisory rather than an access gate.
- **Store overlays instead of patching index values:** deferred; preserving both
  generated and corrected values adds merge/history complexity without a current
  product need.
