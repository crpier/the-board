# ADR 0057 - Worker-authorized media delivery

Date: 2026-08-29
Status: accepted
Supersedes: ADR 0005's public-by-key delivery decision

## Context

Public and Hidden posts share one private R2 bucket. Hidden means available to
any authenticated app user but unavailable to guests. Stable world-readable R2
URLs cannot enforce that rule or revoke guest access when a post becomes Hidden.
Image and video elements also cannot attach the Convex client's Authorization
header, while signed URLs would be transferable bearer credentials until they
expire.

## Decision

Keep R2 private and expose media only through the app Worker's single
`/media/<key>` route. The browser mirrors its one-hour Convex access
token into a Secure, SameSite=Lax cookie scoped to `/media`; the token already
lives in localStorage, so this adds no new script-readable credential. It never
appears in a media URL. Sign-in, refresh, startup, and sign-out synchronize that
cookie.

For every GET or HEAD, the Worker sends the token to the public
`mediaAuthorization:canRead` Convex query. Convex looks up the key through the
meme and template media-key indexes and applies authoritative lifecycle,
private-dogfood, authentication, and visibility rules. Ready Public meme and
template bytes are available to guests. Ready Hidden meme bytes require an
authenticated app identity. Missing, deleted, processing, and unauthorized keys
all return an opaque 404. Invalid or expired cookies retry as a guest so they do
not break Public media; an unavailable authorization backend fails closed.

The Worker streams authorized R2 bodies and preserves HEAD and byte-range video
responses. Browser responses use `private, no-cache, must-revalidate`; denied and
failed responses use `no-store`. No shared edge byte cache bypasses the Worker.
A `?v=2` cache-version query prevents newly rendered cards from reusing the
former immutable response while preserving the pathname understood by the old
Worker during the backend-first rollout. Previously issued URLs remain
authorization-protected on later network requests.

Templates remain Public when ready. Indexing and server-side hashing continue to
use short-lived presigned S3 URLs or R2 credentials directly; those trusted
backend flows do not use the browser route.

## Consequences

Convex authorization is now on the media request path, including video range
requests. This is the correctness-first choice at current traffic and avoids a
cross-system visibility projection whose lag would weaken revocation. Measure it
before adding caching; any future authorization cache must define an explicit
revocation delay.

The system can prevent later network access and cached-response reuse after a
visibility change. It cannot revoke bytes a person already downloaded, retained
in memory, copied, or captured in a screenshot. Hidden is access control, not DRM.
