# ADR 0021 - Cloudflare Workers Static Assets for Production Hosting

Date: 2026-08-02
Status: partially superseded by ADRs 0023 and 0057

ADR 0023 superseded the assets-only implementation detail during private
Dogfood mode. ADR 0057 permanently superseded the direct media origin. The
static-hosting choice and production bucket isolation remain accepted.

## Context

The app is client-rendered (ADR 0002), so production only needs to serve the
static output from `pnpm build`, now Vite per ADR 0058. The production origin is
`https://board.example`. Hosting should remain operationally small and
fit Cloudflare's free tier.

The app also uses R2 for media. Production and development cannot safely share
an R2 bucket: each Convex deployment runs an orphan sweep against its own
database, so one deployment could delete objects owned only by the other.

## Decision

Host `.output/public` as an assets-only Cloudflare Worker, configured by
`wrangler.jsonc` and deployed with Wrangler. Route the Worker through the custom
domain `board.example` and use Static Assets' SPA fallback for direct
requests to client routes.

Use a separate production R2 bucket named `example-production-bucket`, served from
`media.example`. The one-label subdomain stays covered by
Cloudflare's free Universal SSL certificate. Keep its S3 credentials only in the Convex
production environment. The tracked CORS policy allows the production app
origin to read and upload media.

Deploy the backend and frontend explicitly rather than coupling them in one
opaque platform build. Public production Convex URLs are supplied by the
`build:production` script; secrets stay in Convex and Cloudflare.

## Considered alternatives

- **Cloudflare Pages.** It also fits a static SPA, but Workers Static Assets
  keeps the custom domain, asset fallback, and deployment in one current
  Wrangler configuration.
- **A SolidStart server Worker.** Rejected because SSR is disabled and paying
  the runtime and operational cost adds no product value.
- **One shared R2 bucket.** Rejected because deployment-local orphan sweeps make
  cross-environment deletion possible.

## Consequences

- Static asset requests do not require application Worker code; frontend
  hosting remains suitable for the Workers free plan.
- A human must authorize Wrangler, configure Google OAuth's production callback,
  and provision an R2 S3 API token. These credentials are never committed.
- Free allowances are usage limits, not a zero-cost guarantee. R2 can incur
  overage after its monthly allowance, so usage and billing notifications must
  be monitored.
- Production deployment commands and recovery checks live in
  `docs/deployment.md`.
