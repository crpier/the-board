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
node ../scripts/check-messages.mjs
node ../scripts/build-island-host.mjs
cp islands/.wrangler/upstream/LICENSE dist/blood-web-license.txt
node --input-type=module <<'JS'
import {readFileSync, writeFileSync} from "node:fs";
import {bridge} from "./web/bridge.mjs";
const offline = bridge(new WebAssembly.Module(readFileSync("offline/convert.wasm")));
writeFileSync("server/boundary.json", JSON.stringify(offline("boundary", "")));
JS
cp web/*.mjs web/index.html dist/
for sheet in web/*.css; do rm -f "dist/${sheet##*/}"; done
# Keep cascade order while avoiding a connection queue on cold starts.
cat web/board.css web/motion.css web/discovery.css web/account.css web/editing.css \
  web/media.css web/publish.css web/studio.css >dist/styles.css
cp platform/dom.mjs platform/effects.mjs platform/keyboard.mjs platform/modal.mjs platform/runtime.mjs dist/platform/
rm -f dist/controls.mjs dist/effects.mjs
cp ../public/manifest.webmanifest ../public/pwa-*.png ../public/favicon.ico dist/
for font in space-mono anton; do
  cp "../node_modules/@fontsource/$font/files/$font-latin-400-normal.woff2" "dist/$font.woff2"
  cp "../node_modules/@fontsource/$font/LICENSE" "dist/$font-license.txt"
done
cp ../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2 dist/inter.woff2
cp ../node_modules/@fontsource-variable/inter/LICENSE dist/inter-license.txt
rm -f dist/inter-500.woff2 dist/inter-600.woff2 dist/inter-700.woff2
cp ../node_modules/@fontsource/space-mono/files/space-mono-latin-700-normal.woff2 dist/space-mono-700.woff2
node ../scripts/minify-client.mjs
