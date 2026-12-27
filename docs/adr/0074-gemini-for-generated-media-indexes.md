# ADR 0074 — Gemini for generated media indexes

Status: accepted; supersedes the provider split in [ADR 0022](0022-derived-ai-index-with-media-specific-providers.md).

Use the same configured Gemini model for generated image, video, and GIF Meme
Indexes. A single provider keeps credentials, billing, and the request path
shared. Keep provider and model provenance on every existing index; changing
providers does not regenerate imported indexes or alter search or visibility.

Convex reads the verified delivery object from private R2 and sends inline
bytes to Gemini. For GIFs, the media service samples up to six composited frames
and returns JPEGs. Gemini receives the ordered stills together rather than the
unsupported GIF format. The frames are temporary and do not gate publication.
Sampling can miss brief moments; this tradeoff bounds cost and avoids a second
provider or video encode.
