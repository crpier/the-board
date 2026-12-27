# Glossary

Shared domain terms for `the-board`. Keep definitions short and aligned with
`product-overview.md`; record the reasoning behind a term in an ADR when it is
load-bearing.

## Meme

A media post with one primary media item (image, GIF, or video), an optional
title, and tags. Has separate **visibility** (Public or Hidden audience) and
**lifecycle status** (draft, processing, ready, failed, deleted). Guests see
Public ready memes; authenticated users also see Hidden ready memes.

## Feed meme (view-model)

A visible post projected for a particular viewer. The Worker resolves the
current creator name, media revision and viewer-specific report state at
read time. A media URL identifies a post, not a bucket key. Access is checked
again when bytes are requested.

## Guest access

Whether a signed-out visitor can access a meme. A meme has guest access exactly
when it is Public and ready. Hidden memes require authentication. Meme Index
availability and Safety Flags never affect access (ADR 0053).

## Tombstone (delete)

Deleting a meme changes its lifecycle `status` to `deleted`, hiding it from every
audience. An owner's deletion has a 24-hour undo window
before media reclamation. A moderator's deletion records its moderator cause,
makes unclaimed media eligible for reclamation, and cannot be restored by the owner (ADR 0053).

## Tags

Short labels attached to a meme for discovery. **Canonicalized** on write —
lowercased, trimmed, whitespace-collapsed, and de-duplicated — so the same idea
maps to a single tag and tags are reusable across memes. The registry supports suggestions. User tags and indexed tags retain
distinct origins.

## Meme Index

Searchable OCR text, literal description, optional transcript, AI Tags, Safety
Flag and provider/model provenance. A post owner can correct searchable
content, not safety or provenance. Existing indexes survive migration. Missing
indexes never hide posts or prevent publication.

## Relevance search

Blood builds a D1 query over authorized posts and current creator names.
Every meaningful clause must match. Quoted phrases require a contiguous match
within one source. Natural-language queries ignore stopwords unless all words
are stopwords. Explicit tags match literally. See [search rules](../board-blood/README.md#search).

## Media-type browse

A queryless discovery view for image, GIF, or video memes, backed by the public
feed's bounded indexes and ordered newest-first. It applies the same visibility
matrix as the feed: Public ready for guests, with Hidden ready posts also available to authenticated viewers. On `/search`, adding text switches
the selected type from this browse mode to a relevance refinement (ADR 0031).
