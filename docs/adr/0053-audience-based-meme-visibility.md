# ADR 0053 - Audience-based meme visibility

Date: 2026-08-28
Status: accepted; [ADR 0077](0077-public-safety-flag-review.md) supersedes only the exclusion of Safety Flags from admin review.
Supersedes: ADR 0012's reversible visibility mutation, ADR 0022's Safety Flag access gate, ADR 0046's owner-private discovery branches, and ADR 0050's safety/index guest-access reasons

## Context

Meme access combined owner-only private posts, Safety Flag and indexing gates for guests, owner exceptions, and reversible admin visibility changes. Every discovery and interaction path had to reconstruct that matrix. Safety Flags were a low-threshold model opinion rather than a moderation decision, while hiding a meme was overloaded as both privacy and moderation.

## Decision

A meme has one audience property: `public` or `hidden`. A ready public meme is visible to everyone. A ready hidden meme is visible to every authenticated user and unavailable to guests. Authors may publish into either audience. Authors and admins may irreversibly hide a public meme; no command republishes it.

Safety Flags remain advisory derived metadata. They do not affect feed, profile, search, Random, detail, continuation, unfurl, voting, reporting, or review queues.

Deletion remains separate. Author deletion keeps its 24-hour undo window. Admin deletion is final, records moderator provenance, and cannot be restored by the author. Admins can choose hide when signed-in access is acceptable or delete when content must disappear for everyone.

The common read predicate is:

```ts
meme.status === "ready" &&
  (meme.visibility === "public" || viewer.isAuthenticated);
```

## Consequences

- Owners have no special read audience; authenticated discovery includes hidden memes from every author.
- Guest-access card status has only audience/lifecycle reasons, never AI indexing reasons.
- Write APIs are narrow commands: metadata edit, irreversible hide, undoable owner delete, and final moderator delete.
- Existing private rows and existing offensive rows migrated to hidden before the storage schema was narrowed to public/hidden.
- Stable R2 URLs do not yet enforce the hidden audience at the byte layer. Issue #205 tracks that required follow-up; until it lands, application metadata and discovery enforce the rule but a known media URL remains reachable.
