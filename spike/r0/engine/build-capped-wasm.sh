#!/bin/sh
# Rebuild the pinned quickjs-wasi 3.12.0 / QuickJS-NG 0.19.0 WASM with a 128 MiB
# linear-memory maximum. Does not download anything at guest runtime.
set -eu

ROOT=$(CDPATH= cd -- "$(dirname "$0")/../../.." && pwd)
OUT="$ROOT/spike/r0/engine/quickjs-capped.wasm"
WORKDIR=${R01_BUILD_DIR:-/tmp/r01-build}
WRAPPER_TAG=quickjs-wasi@3.12.0
WRAPPER_COMMIT=866cb01c0a25fe34fd12ce0da76760b8e6096703
ENGINE_COMMIT=1be9d97be830a174ac53ff64fa3d819d264c62df
SDK_VERSION=32
SDK_SHA256=383be7fe00ae04691e1859164fd99970a528c55d624b886ed59f7933898b933d
EXPECTED_SHA256=138cd1426f303b0508b0aad7f04f391eabcb919011c800f5922dc053d37f21aa

case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) PLATFORM=arm64-macos ;;
  Darwin-x86_64) PLATFORM=x86_64-macos ;;
  Linux-aarch64) PLATFORM=arm64-linux ;;
  Linux-x86_64) PLATFORM=x86_64-linux ;;
  *) echo "unsupported platform: $(uname -s)-$(uname -m)" >&2; exit 1 ;;
esac

mkdir -p "$WORKDIR"
SDK_ARCHIVE="$WORKDIR/wasi-sdk-${SDK_VERSION}.0-${PLATFORM}.tar.gz"
SDK_DIR="$WORKDIR/wasi-sdk-${SDK_VERSION}.0-${PLATFORM}"
SRC_DIR="$WORKDIR/quickjs-wasi-3.12.0"

if [ ! -f "$SDK_ARCHIVE" ]; then
  curl -L --fail -o "$SDK_ARCHIVE" \
    "https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-${SDK_VERSION}/wasi-sdk-${SDK_VERSION}.0-${PLATFORM}.tar.gz"
fi

ACTUAL_SDK_SHA=$(shasum -a 256 "$SDK_ARCHIVE" | awk '{print $1}')
if [ "$PLATFORM" = "arm64-macos" ] && [ "$ACTUAL_SDK_SHA" != "$SDK_SHA256" ]; then
  echo "wasi-sdk archive hash mismatch: $ACTUAL_SDK_SHA" >&2
  exit 1
fi

if [ ! -x "$SDK_DIR/bin/clang" ]; then
  tar -xzf "$SDK_ARCHIVE" -C "$WORKDIR"
fi

if [ ! -d "$SRC_DIR/.git" ]; then
  git clone --depth 1 --branch "$WRAPPER_TAG" --recurse-submodules \
    https://github.com/vercel-labs/quickjs-wasi.git "$SRC_DIR"
fi

cd "$SRC_DIR"
test "$(git rev-parse HEAD)" = "$WRAPPER_COMMIT"
test "$(git -C quickjs-ng rev-parse HEAD)" = "$ENGINE_COMMIT"

if ! grep -q -- '--max-memory=134217728' Makefile; then
  patch -p1 < "$ROOT/spike/r0/engine/max-memory.patch"
fi

make WASI_SDK="$SDK_DIR" WASM_OPT=/usr/bin/false clean
make WASI_SDK="$SDK_DIR" WASM_OPT=/usr/bin/false quickjs.wasm

ACTUAL_SHA=$(shasum -a 256 quickjs.wasm | awk '{print $1}')
echo "built sha256 $ACTUAL_SHA"
if [ "$PLATFORM" = "arm64-macos" ] && [ "$ACTUAL_SHA" != "$EXPECTED_SHA256" ]; then
  echo "rebuilt WASM hash mismatch" >&2
  exit 1
fi

cp quickjs.wasm "$OUT"
echo "wrote $OUT"
