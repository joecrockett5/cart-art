#!/usr/bin/env bash
# Builds crates/cart-render-wasm and runs wasm-bindgen into web/src/render/pkg.
set -euo pipefail
cd "$(dirname "$0")/.."
PROFILE="${PROFILE:-release}"
flag=""; [ "$PROFILE" = release ] && flag="--release"
cargo build -p cart-render-wasm --target wasm32-unknown-unknown $flag
want="$(grep -m1 '^wasm-bindgen = ' Cargo.toml | sed -E 's/.*"=?([0-9.]+)".*/\1/')"
have="$(wasm-bindgen --version | awk '{print $2}')"
if [ "$want" != "$have" ]; then
  echo "wasm-bindgen-cli $have does not match the crate's $want: cargo install wasm-bindgen-cli --version $want --locked" >&2
  exit 1
fi
wasm-bindgen --target web --out-dir web/src/render/pkg \
  "target/wasm32-unknown-unknown/$PROFILE/cart_render_wasm.wasm"
ls -l web/src/render/pkg/*.wasm
