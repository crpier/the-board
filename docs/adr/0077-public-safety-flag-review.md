# Review public Safety Flags without changing access

Admins need to find potentially offensive posts that guests can see. Keep
[ADR 0053](0053-audience-based-meme-visibility.md)'s audience rules, but let
admins review a live list of ready Public posts with a positive Safety Flag.
The flag is advisory: turning it into a report would require a decision on
every model prediction and could leave stale work after a visibility change.

Index the existing per-post verdict alongside visibility and lifecycle.
Generated, imported and copied index results already maintain it. Review
posts individually, not just feed representatives: hiding one copy may still
leave another available to guests. Only explicit moderation changes access.
