# ADR 0027 - Parallel Profile-Name Search

Date: 2026-08-12
Status: accepted

## Context

The search page found memes only through their denormalized content index. Author
names are intentionally absent from that index because meme attribution resolves
the author's current display name at read time (ADRs 0006 and 0010). As a result,
a creator visibly credited in the feed could return no search result.

Adding an author's name to every authored meme would make profile renames a
multi-row migration and could leave attribution and search disagreeing. Searching
users by scanning the table would not scale.

## Decision

The search page runs two relevance searches in parallel: the existing meme search
and a bounded profile search over `users.searchName`. It presents matching,
visit-worthy profiles in a distinct **People** section, followed by up to three
of each matching creator's latest visible memes in **From matching creators**,
then content-index matches in **Content matches**. A meme already surfaced for a
matching creator is not repeated in the content section.

`searchName` is the user's current public display name (`displayName ?? name ??
"Anon"`). It is optional for additive deployment and backed by a Convex search
index. The Convex Auth create/update callback, including provider-name refreshes,
and the display-name mutation update it in the same transaction as the source
change. A bounded, idempotent migration fills it for existing users.

Profile search evaluates a bounded relevance-ranked candidate set and retains
only accounts with at least one public, ready post that the current viewer can
open. Guests additionally require a completed, safe Meme Index, matching the
profile and other guest discovery surfaces; private posts never qualify. This
read-time check avoids maintaining a second, drift-prone publication flag on the
user row.

Profile search returns at most five result view-models containing the public
display name, profile link, and up to three feed-ready authored memes. Authored
memes use the same guest safety and public-ready visibility matrix as profile
browsing, remain reverse chronological within each creator, and honor the active
media-type refinement. Its guest media-refinement index uses the abbreviated
name `by_author_visibility_status_safetyVerdict_mediaType` to remain within
Convex's 64-character identifier limit. A matching person may remain in People
when the media refinement leaves no authored preview, because it filters memes
rather than identities. The result never returns email, auth-provider data, or raw foreign
keys. The private-production access gate applies before any result is returned.

## Consequences

- Searching a name visible in attribution leads directly to that creator's
  profile and latest posts the viewer can open; empty profiles and profiles with
  only private or otherwise unavailable posts stay out of People results.
- Creator-attributed previews have no synthetic content-match excerpt: their
  section label and live author attribution explain why they appeared.
- Meme documents still exclude author names, preserving live attribution and
  avoiding rename fan-out.
- Search can return a profile even when no meme content matches the same words;
  empty and instructional copy therefore refers to both people and memes.
- Existing deployments must run `users:backfillSearchNames` after deploying the
  additive field and index.
