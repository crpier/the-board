# ADR 0025 - Rotating Autoloop Fixtures

Status: Accepted

## Context

Browser-only exploratory runs repeatedly see the same sparse development data. Uploading through the UI exercises publishing, but cannot efficiently establish coherent moderation, indexing, duplicate, lifecycle, role, vote, report, and Template states. Giving the exploratory model a shell or unrestricted database writer would make runs unsafe and findings difficult to reproduce.

## Decision

The local Pi autoloop runs one trusted argument-array setup command before each browser cycle. That command invokes an internal Convex action which rotates through four named scenarios: `community`, `indexing`, `moderation`, and `edge-cases`. Developers may also explicitly select a named scenario; recreating it replaces rather than accumulates fixture rows.

The action writes directly through internal mutations while preserving application invariants. It owns stable synthetic users, transactionally removes only their prior fixture graph, and activates one focused scenario. Bundled image, GIF, and video objects are uploaded to development R2 once and their keys are reused. A bounded singleton stores the next scenario and those keys.

The action refuses to run unless the deployment variable `ALLOW_DEV_FIXTURES` is exactly `true`. Production must never set that variable. The explorer itself remains browser-only: it cannot invoke Convex or shell tools. The autoloop may allow configured API and media origins for subresource requests, but top-level navigation remains confined to `http://localhost:5000`.

## Consequences

- Runs get broad, reproducible state coverage without accumulating fixture rows.
- Scenario setup can bypass public auth, rate limits, and lifecycle entry points, so it tests read models and downstream behavior rather than proving every write path.
- The production schema contains an empty `devFixtureState` table, but product code never reads it.
- Fixture users remain in the development user roster; only their authored fixture graph rotates.
- The tracked autoloop origins are tied to the current shared development deployment and must change if that deployment changes.
