#!/bin/sh
# Keep upstream web isolated from the application's blood_web workspace.
set -eu
cd "$(dirname "$0")"
export LC_ALL=C
rev=5dabcfa6075f2bbea48917e94f46b3ecaa34bf3f
digest=3625fb3526bab329f84f00558247ed83c5e3d5539954b17ab9011909df2dfcb8
verify() {
  (cd "$1" && actual=$(sha256sum LICENSE js/blood-dom.js pkg/web/*.blood) &&
    test "$(printf '%s\n' "$actual" | sha256sum)" = "$digest  -")
}
if [ ! -d .wrangler/upstream ]; then
  mkdir -p .wrangler
  tmp=$(mktemp -d .wrangler/fetch.XXXXXX)
  trap 'rm -rf "$tmp"' EXIT
  gh api "repos/anomalyco/blood-web/tarball/$rev" >"$tmp/source.tar.gz"
  mkdir "$tmp/web"
  tar -xzf "$tmp/source.tar.gz" -C "$tmp/web" --wildcards --strip-components=1 \
    '*/LICENSE' '*/pkg/web/*.blood' '*/js/blood-dom.js'
  verify "$tmp/web"
  mv "$tmp/web" .wrangler/upstream
fi
verify .wrangler/upstream || { echo 'Unexpected blood-web files or digest' >&2; exit 1; }
out=../board-blood/dist
rm -f "$out/settings.wasm"
mkdir -p "$out"
blood build board_islands.root --release --opt z --emit cdylib --target wasm32-unknown-unknown -o "$out/islands.wasm"
node ../scripts/build-island-host.mjs
cp .wrangler/upstream/LICENSE "$out/blood-web-license.txt"
