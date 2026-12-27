# The Board

A browse-first meme board: guests browse public memes; authenticated users upload and report; admins moderate.

## Language

### Discovery

**Meme discovery**:
The read-time selection of visible memes for browsing paths: public feed pages, media-type browse, creator profiles, People search previews, Random, and horizontal detail continuation. It applies viewer visibility, lifecycle status, media type, and chronological ordering before cards are hydrated.
_Avoid_: Feed service, visibility layer

**Discovery page stream**:
The client-side accumulation of a paginated discovery read. It combines the reactive first page, cursor-based appends, stale-page discard, identity-keyed reset, sentinel-triggered loading, and route-selected first-page reconciliation. Routes still own URL state, loading/error copy, empty states, and card rendering.
_Avoid_: Infinite scroll helper, feed hook

**Search expression**:
A committed search query made of natural-language text plus optional `field:value` clauses. It is edited in the global nav, becomes discovery only after Enter, and remains the raw shareable `q` value on the results route.
_Avoid_: Search filters object, live search

**Meme visibility**:
A meme's audience: Public includes everyone, while Hidden includes authenticated users only. Hiding is permanent; it is not deletion or owner-only privacy.
_Avoid_: Private, moderation status

**Moderator deletion**:
A final removal by an admin, unavailable to every audience and not reversible by the author. Distinct from an author's undoable deletion.
_Avoid_: Hide, owner deletion

**Exact-media group**:
The durable identity shared by Meme posts whose server-verified original bytes have the same SHA-256. Posts retain separate authorship, metadata, visibility, lifecycle, and URLs; the group owns audience-specific discovery representatives. Distinct from immutable `duplicateOf` upload provenance and from perceptual similarity.
_Avoid_: Duplicate chain, canonical meme

### Meme Creator

**Meme Creator**:
The in-app tool that composes a flat static image from a base image with optional captions and inserted images, then hands it to the standard upload pipeline. The backend cannot distinguish a created meme from a directly uploaded one.
_Avoid_: Editor, generator, remix tool

**Template**:
A reusable base image in the template library, distinct from a Meme: it has no feed presence. Any user may create one (opt-in when publishing from a picked or pasted local base image); it shares the meme lifecycle mechanics: owner deletion, admin removal, reporting, soft delete with undo.
_Avoid_: Base meme, blank, stock image

### Tagging & Indexing

**Tag**:
A user-authored, freeform label on a meme. Canonicalized, clickable, and feeds search. Distinguished from an AI Tag only by who authored it.

**AI Tag**:
A label initially assigned by the AI indexing process, drawn preferentially from tags already in use on the board. Plays the same UX role as a Tag (clickable, searchable) but stays in the visually distinct Meme Index channel. The meme owner may correct AI Tags from the detail page; ordinary Tag edits never overwrite them, while re-indexing may replace them. Imported legacy labels (reaction, shitpost, dark-humor) are AI Tags.

**Safety Flag**:
An advisory AI-assigned signal that a meme is potentially offensive, at the "wouldn't post in a work channel" threshold. Admins can review flagged Public posts. The flag does not determine audience, create a report, or change moderation state. Not a Tag.

**Meme Index** (or **Index record**):
The bundle of initially AI-derived artifacts about one meme: OCR text, description, transcript, AI Tags, Safety Flag, and model/version provenance. Separate from ordinary meme metadata and regenerable. The owner may correct searchable index content; the Safety Flag and provider/model provenance remain system-owned and read-only.
