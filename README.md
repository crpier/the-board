# The Board

Browse, search, make and share memes. Guests can see public posts. Sign in with
Google to publish, see hidden posts or report content. The supported client is
the web app, including its Android share target.

## Run with synthetic data

Install Node 26, pnpm 12, Blood 0.0.25, Clang and `wasm-ld` 23. Set
`BLOOD_WASM_LD` to the linker path if necessary. The first build of the
[browser islands](board-blood/islands/README.md) also needs a configured GitHub CLI
(`gh`), GNU tar and `sha256sum` to fetch and verify Anomaly's framework.
From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open `http://127.0.0.1:5000/`. The preview uses local, disposable data; open
`/login?return=/` for a synthetic account. No Cloudflare credentials are needed.
Restarting clears in-memory changes. Rebuild after source edits. Override the
port with `BOARD_PREVIEW_PORT`.

## Verify

1. Install the [codec prerequisites](board-codec/README.md), including
   ImageMagick 7, FFmpeg and ffprobe. `pnpm check` checks formatting and lint,
   builds all packages and runs the Blood, Node and local Wrangler tests.
2. `pnpm test:browser` builds the web app and runs the synthetic Chromium suite
   with hardware WebGL. Use `CHROMIUM` to override `/usr/bin/chromium`.
3. `pnpm validate:merge` runs both. No production deployment is part of testing.

## Architecture

Blood owns application logic. Browser and Worker JavaScript connect the Wasm
modules to browser APIs and Cloudflare. A public gateway forwards to a private
Worker with D1, private R2, an upload queue and a native Blood media processor.
Existing indexed text is searchable. Production does not run AI inference.

- [Product behavior and permissions](docs/product-overview.md) and [glossary](GLOSSARY.md)
- [Browser, Worker, preview and offline import](board-blood/README.md)
- [Production operations and recovery](board-blood/cutover.md)
- [PWA sharing and device checks](docs/pwa-sharing.md)
- [Architecture decisions](docs/adr/) — older decisions describe retired stacks.

The checked-in app configuration is for local testing. Do not deploy it or
publish a testing bridge. Keep real data, operator configuration and credentials
outside source control.

## License

The Board's original code and documentation are available under the
[MIT License](LICENSE). Third-party software, fonts and media retain their
own licenses. See the [vendored lint rules](tools/oxlint/anti-slop/UPSTREAM.md)
for their license notices. The project license does not grant rights to
user-uploaded content.
