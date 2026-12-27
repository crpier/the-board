#!/bin/sh
# Keep upstream web isolated from the application's blood_web workspace.
set -eu
cd "$(dirname "$0")"
export LC_ALL=C
rev=5dabcfa6075f2bbea48917e94f46b3ecaa34bf3f
digest=c9ff283bd3264b819200c2796a9b1fbf7816bf3b3967400b6cc74f301f32976b
verify() {
  (cd "$1" && actual=$(sha256sum LICENSE js/blood-dom.min.js pkg/web/*.blood) &&
    test "$(printf '%s\n' "$actual" | sha256sum)" = "$digest  -")
}
if [ ! -d .wrangler/web ]; then
  mkdir -p .wrangler
  tmp=$(mktemp -d .wrangler/fetch.XXXXXX)
  trap 'rm -rf "$tmp"' EXIT
  gh api "repos/anomalyco/blood-web/tarball/$rev" >"$tmp/source.tar.gz"
  mkdir "$tmp/web"
  tar -xzf "$tmp/source.tar.gz" -C "$tmp/web" --wildcards --strip-components=1 \
    '*/LICENSE' '*/pkg/web/*.blood' '*/js/blood-dom.min.js'
  verify "$tmp/web"
  mv "$tmp/web" .wrangler/web
fi
verify .wrangler/web || { echo 'Unexpected blood-web files or digest' >&2; exit 1; }
out=../board-blood/dist
rm -f "$out/settings.wasm"
mkdir -p "$out"
blood build board_islands.root --release --opt z --emit cdylib --target wasm32-unknown-unknown -o "$out/islands.wasm"
cp .wrangler/web/js/blood-dom.min.js "$out/blood-dom.mjs"
cp .wrangler/web/LICENSE "$out/blood-web-license.txt"
