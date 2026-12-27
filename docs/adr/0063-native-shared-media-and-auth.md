# Native shared media uses a private recovery draft and existing authentication

> Superseded by [ADR 0073](0073-retire-native-android.md). Native sharing/auth and
> its callback opt-in are retired; the original decision below is historical.

Android receives one image/GIF/video through `expo-share-intent` in an installed
build, not Expo Go (issue #246). Unlike the web's memory-only drafts, native
shares need a private cache snapshot and atomic metadata journal: the sender's
URI grant and the app process may not survive a browser OAuth detour. Drafts are
deployment-scoped, expire after 24 hours (reclaimed on next launch), and are
cleared on discard, confirmed replacement, publish success and explicit sign-out.
They are not guaranteed durable storage; Android may evict the cache. Backup is
disabled, and auth secrets live separately in SecureStore. A staged snapshot
prevents filename collisions while asking whether to replace an existing draft.

Google uses the existing Convex Auth provider and its verifier/code exchange,
with a system browser session and one exact environment-opted-in development
callback. The web SITE_URL and Google backend callback stay unchanged. Native
media uses the app's own token in the existing media-only Cookie header, scoped
to an explicitly configured HTTPS Worker origin and `/media/` path; it never
copies browser cookies or forwards credentials to arbitrary media URLs. This
is not a solution for production Cloudflare Access.

Publish is an explicit user action using the existing authorized R2 and
`createMeme` pipeline, not a separate backend upload API. Native hashing/upload
avoid materializing entire videos in JS. We deliberately do not add an offline
queue or automatic retries: the existing action is not idempotent, so an
interrupted/ambiguous publish requires checking the feed and acknowledging a
possible duplicate before retrying. Native build and device OAuth/share/publish
verification remain mandatory before this can be considered ready.
