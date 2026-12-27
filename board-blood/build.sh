#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p dist/platform
sh islands/prepare.sh
build() {
  blood build "$1" --release --opt z --emit cdylib --target wasm32-unknown-unknown -o "$2"
}
build board_browser.dispatch dist/board.wasm
build board_canvas.dispatch dist/canvas.wasm
build board_upload.dispatch dist/uploads.wasm
build board_receiver.dispatch dist/creator.wasm
build board_server.dispatch server/worker.wasm
build board_offline.dispatch offline/convert.wasm
build board_islands.root dist/islands.wasm
node ../scripts/build-island-host.mjs
cp islands/.wrangler/upstream/LICENSE dist/blood-web-license.txt
node --input-type=module <<'JS'
import {readFileSync, writeFileSync} from "node:fs";
import {bridge} from "./web/bridge.mjs";
const offline = bridge(new WebAssembly.Module(readFileSync("offline/convert.wasm")));
writeFileSync("server/boundary.json", JSON.stringify(offline("boundary", "")));
JS
cp web/* dist/
cp platform/dom.mjs platform/effects.mjs platform/keyboard.mjs platform/modal.mjs platform/runtime.mjs dist/platform/
rm -f dist/controls.mjs dist/effects.mjs
cp ../public/manifest.webmanifest ../public/pwa-*.png ../public/favicon.ico dist/
for font in inter space-mono anton; do
  cp "../node_modules/@fontsource/$font/files/$font-latin-400-normal.woff2" "dist/$font.woff2"
  cp "../node_modules/@fontsource/$font/LICENSE" "dist/$font-license.txt"
done
for weight in 500 600 700; do
  cp "../node_modules/@fontsource/inter/files/inter-latin-$weight-normal.woff2" "dist/inter-$weight.woff2"
done
cp ../node_modules/@fontsource/space-mono/files/space-mono-latin-700-normal.woff2 dist/space-mono-700.woff2
