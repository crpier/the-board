# Retire voting without risking content or schema deployment

Remove voting, its public API, counters in read models, and vote-based ordering.
The original removal covered web and Android; web/PWA is now the only supported
client following native retirement (ADR 0073). Feeds and creator profiles are chronological; search
relevance, Random, exact-media grouping, authorization, and reporting are
unchanged. This supersedes the voting portions of ADRs 0004, 0017, 0029, 0034,
0038, and 0056, and the Android voting follow-up in ADR 0062.

Vote tables, counters and voting APIs are absent from the supported schema and
backend. Keep the generic migrations component to preserve unrelated migration
history. Restore legacy snapshots only in isolation and use a separately reviewed
forward-compatible migration before adopting the current schema; do not import
legacy counter fields directly or roll back the whole application and undo newer
auth/media protection.

Legacy Top arguments/bookmarks resolve to chronological browsing. Old clients
must refresh/update and discard old ranking cursors.
