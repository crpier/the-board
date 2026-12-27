# Production Android keeps both identity boundaries

> Superseded by [ADR 0073](0073-retire-native-android.md). The private Access gate
> ended before native retirement. This is historical protocol context, not a
> supported build or current production access requirement.

The production Android app has a separate package, OAuth scheme and privately
held release-signing key from the development client. Convex Auth still identifies
the viewer and enforces the owner/visibility rules; a distinct Cloudflare Access
application session is required for the protected media origin. We do not remove
Access, expose R2, embed a service token, or add an alternative media endpoint.

Use the encrypted browser-token transfer protocol implemented by
`cloudflare/cloudflared` (reviewed at commit
`56fe33a9303e369975fc049469d37a32a2431634`). Each attempt generates an ephemeral
NaCl box keypair with native secure randomness; only its public key travels to
the pinned HTTPS login/transfer endpoints. Authenticated decryption precedes token
use. The native client retains only the application token, not the returned
organization token. Local issuer/audience/expiry checks scope its use; they are
not signature verification or authorization. Cloudflare validates the token on
each protected request, and the Worker separately checks Convex authorization.

The application token is stored in SecureStore, tied to the current Convex login
subject. Sign-out, subject changes and expiration invalidate local use; an
explicit reconnect returns to the browser. Clearing the native token does not
sign the browser out of its own Cloudflare/Google session. Neither token goes to
avatars, R2, arbitrary origins or the transfer service. This is an upstream CLI
protocol integration, not a supported mobile SDK; upstream changes and Android
browser/background behavior require installed-device verification. A failed
handoff must fail closed, never fall back to weaker media access.
