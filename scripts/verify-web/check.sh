#!/bin/sh
# Build outside the application workspace to catch accidental dependencies.
set -eu
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp ./*.blood ./weather.mjs "$tmp/"
cp -R ../../board-blood/platform "$tmp/"
cd "$tmp"
blood check
blood lint
blood build weather.dispatch --release --opt z --emit cdylib --target wasm32-unknown-unknown -o weather.wasm
node --test weather.mjs
