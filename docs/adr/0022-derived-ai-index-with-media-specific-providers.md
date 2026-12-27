# ADR 0022 - Derived AI Index with Media-Specific Providers

Date: 2026-08-02
Status: accepted (owner-correction policy superseded by ADR 0024; Safety Flag access gating superseded by ADR 0053; advisory browser-hash trust superseded by ADR 0056)

## Context

Search only used user titles and Tags, while the existing backup corpus already
contains OCR, descriptions, transcripts, labels, and model provenance. Public
browsing also needs a low-threshold safety gate, and exact duplicates should not
repeat model work. These values are derived and may be regenerated; they must
not become user-owned metadata.

No one hosted provider fits every accepted medium: Anthropic handles still
images and GIFs, while Gemini handles video and audio. Convex actions can call
both without adding a separate AI worker.

## Decision

Store one `memeIndexes` row per meme. A completed Meme Index owns OCR text,
description, transcript, AI Tags, Safety Flag, review advisory, provider/model,
and the Tag vocabulary supplied to the model. User Tags remain on `memes`.

Denormalize only query-critical derived values onto the meme:

- the relevance-search document combines title, user Tags, AI Tags, OCR,
  description, and transcript;
- `safetyVerdict` lets feed, search, profile, random, detail, and unfurl queries
  enforce guest safety with indexes rather than post-read filtering.

Guests see only public, ready, indexed, non-offensive memes. Signed-in users see
all public, ready memes; owners additionally retain existing access to their own
private memes. A Safety Flag is not visibility moderation and never changes a
meme to private.

Fresh uploads hash original bytes in the browser before upload. SHA-256 matches
are advisory: publish succeeds, points to the original for uploader/admin
warnings, and copies the original Meme Index when available. This original
trust model was superseded when hashes gained discovery and engagement meaning;
ADR 0056 makes fresh-upload hashing server-authoritative.

After media processing, an internal Convex action calls the configured Anthropic
model for images/GIFs or Gemini model for video. Provider output crosses one
validated structured-result mutation also used by corpus import. Failures retry
twice, then park for an admin-triggered re-run.

Maintain a Tag registry with `user` or `ai` origin. User use takes provenance
precedence. The current full registry is supplied to indexing prompts with a
hard size bound; shortlisting is deferred until vocabulary growth demands it.

The backup import is a special pre-optimized source: preserve bytes exactly,
validate actual SHA-256, detected MIME type, SQLite media type, and normal size
ceilings, then attach SQLite rows by hash. Deterministic R2 keys plus hash-based
upserts make uploads and writes resumable. Preserve useful source-row,
dimensions, duration, transcript/review, timing, and ingest provenance on the
Meme Index. Legacy `reaction`, `shitpost`, and `dark-humor` labels become AI
Tags; `offensive` becomes the Safety Flag rather than a Tag.

## Consequences

- Derived writes update a separate record plus the meme's search/safety fields
  atomically, preventing provenance from leaking into user edits.
- Feed-shaped reads add one indexed Meme Index lookup per card to resolve AI
  Tags. This is acceptable at current page sizes; denormalizing AI Tags is a
  future option if read amplification becomes material.
- Two provider integrations and model credentials increase operational surface,
  but avoid self-hosted media/AI compute and preserve native GIF/video handling.
- Unindexed or permanently failed memes remain available after sign-in but are
  invisible to guests, so a provider outage fails closed for the public surface.
- Existing hashes remain stable because import and future optimization capture
  original-byte SHA-256 before any transformation.

## Alternatives considered

- **Put AI fields directly on `memes`:** rejected because user and derived
  ownership would blur, model retries would churn feed documents, and provenance
  would be harder to replace atomically.
- **Use one provider:** rejected because video and GIF support would force media
  conversion or lose native audio/video understanding.
- **Run models in an external worker:** rejected for now because hosted APIs fit
  Convex actions and a worker would add infrastructure without reducing model
  dependency.
- **Vector search:** deferred; the existing relevance search can index all text
  signals without a second discovery mode.
