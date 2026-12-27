#!/bin/sh
# Build all packages from source before loading any native or Wasm artifacts.
set -eu
cd "$(dirname "$0")"
check_package() {
  blood test
  blood check
  blood lint
}
(
  cd ../board-codec
  check_package
  blood build --release -o board_codec
)
sh islands/prepare.sh
check_package
sh build.sh
sh ../scripts/verify-web/check.sh
node --test verify*.mjs
node smoke-worker.mjs
