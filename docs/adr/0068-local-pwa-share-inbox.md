# Receive Android PWA shares into a local, pre-auth inbox

> [ADR 0075](0075-pending-phone-shares.md) supersedes the manual handoff and
> post-submission retention below. The pre-auth storage boundary still applies.

Android's share target delivers files before the web app necessarily has a signed-in
viewer. Persist original incoming files atomically in a bounded origin-local inbox
before redirecting to the application, rather than forwarding them to a server or
coupling delivery to an authenticated upload. The inbox is explicitly browser-profile
owned, not account-owned; signing out does not erase it and the UI discloses that.

Keep the first proof separate from the upload draft: an explicit handoff cannot
replace a dirty draft, and a successful handoff/publication does not destroy the
original shared copy. This costs an extra user step and explicit inbox removal, but
preserves recoverability without pretending the existing session-only editor is a
persistent, idempotent upload queue. Use the existing Publish action and validation;
never publish on share receipt. No app-shell/private-media cache is introduced.

The subsequent persistent editor is covered by [ADR 0069](0069-persistent-upload-drafts.md).
It does not change the inbox's pre-auth, browser-profile-local ownership boundary.
