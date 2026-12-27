# Native Blood media processor

`package.blood` pins Blood 0.0.23. If needed, run `blood toolchain install 0.0.23`.
From `board-codec/`, with Clang, ImageMagick 7, FFmpeg
(including libx264) and ffprobe on PATH:

```sh
blood check
blood test
blood lint
blood build --release -o board_codec
./board_codec serve 8912
```

The codec exposes only `main` to Blood callers. The native Linux listener
binds `127.0.0.1:8912`. The Board integration test
starts its own instance on an ephemeral port. Use synthetic data locally.
The mixed-upload test uses libvpx and libopus to convert the repository's
keyboard fixture to WebM. It checks H.264 and AAC track durations for MOV
and WebM delivery while a truncated MP4 in the same batch fails.
There is no public endpoint or production sandbox configuration here.

The CLI returns 0 on success, 2 for a wrong argument count or malformed
port, and 1 for processing, listener or output failure.

The listener prints its port on startup (`0` selects an ephemeral port).
Three Blood tasks accept one fixed-length HTTP/1.1 POST per connection.
Headers are limited to 16 KiB, input reads have a 15-second idle limit
and each child process has a 145-second deadline. Response writes can
block on slow readers. Use trusted local clients only: chunked transfer, keep-alive and public
traffic are unsupported. The listener streams each POST to `input` in
a fresh private directory, invokes `board_codec ACTION MIME` via the
executable resolved through `/proc/self/exe`, serves the result and removes the directory.
The binary requires a private working directory; its filenames are fixed.

1. `/optimize` returns the delivery file. Blood selects the decoder, checks
   limits and assembles argument vectors without a shell. Stills fit within
   1920×1920. Compatible H.264 video is copied; other video is transcoded.
   Audio, if present, is encoded as AAC. GIFs retain the original bytes if
   optimization fails to reduce size or alters composited pixels or delays.
2. `/fingerprint` returns `phash-dct63-v1` samples. Blood computes the DCT
   and median threshold. Decoder and resampling differences can change bits
   compared with the earlier Pillow processor; existing fingerprints remain
   readable. Low contrast slots are null.
3. `/gif-frames` returns up to six ordered base64 JPEGs for indexing.

The GIF decoder limits work to 480 frames and 320 million total canvas pixels.
This also applies to optimization. Test these limits and container resources
against the intended corpus before enabling processing.

## Private Cloudflare staging

Build the Linux x86-64 `board_codec` release first. The Docker context
includes only that executable and `nginx.conf`. `docker build -t board-codec .`
packages it with ImageMagick 7, FFmpeg and nginx. The non-root container
runs the codec on loopback. nginx accepts only the three processor paths
and a readiness check on port 8080, buffers chunked uploads into sized
requests, and streams responses. Never publish this port to the internet.

The [private Worker adapter](../board-blood/codec.mjs) imports the server
Wasm built by `pnpm build` from the repository root. Build it before packaging
the adapter; compiling the native binary alone is not sufficient. Blood
selects the endpoint, instance settings and readiness deadlines. The adapter
routes private service calls
to one Durable Object, disables outbound internet from the container and
sets a 30-second inactivity timeout. An idle container can take time to
start. Readiness is retried; a streamed conversion is not. Use only synthetic
media in staging. Local tests of the native executable alone do not exercise
container buffering or the installed Debian codecs.
