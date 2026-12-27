# ADR 0023 - Private Production Dogfood Mode

Date: 2026-08-08
Status: accepted
Supersedes: ADR 0021's assets-only implementation detail while private mode is active

## Context

Production sometimes needs to stay fully deployed for owner dogfooding without
being browseable, indexable, or archivable. Protecting only the app hostname is
insufficient: the browser talks directly to Convex, share links use the public
`.convex.site` origin, and media has historically used a public R2 custom
domain.

`robots.txt`, `noindex`, and obscure URLs are crawler hints, not access control.
They cannot satisfy this requirement.

## Decision

Private dogfood mode uses independent edge, backend, and media controls:

1. A Cloudflare Access self-hosted application protects
   `board.example`. Its default-deny policy allows one exact owner email.
2. Setting the production Convex variable `PRIVATE_DOGFOOD_EMAIL` enables a
   backend gate. Convex Auth places the verified provider email in a signed JWT
   claim; application reads return no data to guests or any other identity,
   writes reject them, and public meme unfurls return a generic `404` with
   `X-Robots-Tag: noindex, nofollow, noarchive`. Convex Auth routes remain
   reachable so the owner can still sign in. Removing the variable restores the
   normal public behavior.
3. During private mode, Convex resolves media to
   `https://board.example/media/<key>`. The frontend Worker streams that
   path from its production R2 binding, placing media behind the same Access
   application. The old R2 custom domain and `r2.dev` access are disabled.
   Model indexing receives short-lived presigned R2 URLs instead of depending
   on the browser-facing media origin being public.
4. The Worker explicitly disables its `workers.dev` route and preview URLs.

The Access email and `PRIVATE_DOGFOOD_EMAIL` must be identical to the email in
the owner's Convex/Google identity. Access authentication and app authentication
remain separate, intentional gates.

## Consequences

- Production compute, data, auth, uploads, indexing, and real routing remain in
  use while only the owner can exercise the product.
- A caller bypassing the frontend still cannot read application data from
  Convex. A known media key stops working once alternate R2 public access is
  disabled.
- Private mode does not erase snapshots created before activation. Existing
  archive/search removals must be requested from those providers separately.
- Repository visibility is independent of runtime privacy. The repository was
  made private during the first activation; returning the app to public
  operation does not require making its source public.
- Returning to public operation removes the Convex variable and Access
  application. ADR 0057 later made the authorizing Worker route permanent;
  production media must not return to a direct R2 custom domain.
