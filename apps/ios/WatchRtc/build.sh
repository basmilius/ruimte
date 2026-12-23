#!/bin/sh
set -eu

# Builds the WebRTC library of Voice on the watch, for a device and the simulator, and turns Voice on in this checkout:
# `Configuration/Watch.xcconfig` reads the file this leaves in `target`.
cd "$(dirname "$0")"

# A build machine may come without Rust; a person installs it themselves.
if ! command -v rustup >/dev/null 2>&1; then
    if [ -z "${CI:-}" ]; then
        echo "Voice on the watch needs Rust: https://rustup.rs" >&2
        exit 1
    fi
    brew install rustup
    PATH="$(brew --prefix rustup)/bin:$PATH"
fi

rustup toolchain install
cargo build --release --locked --target aarch64-apple-watchos --target aarch64-apple-watchos-sim
cp Voice.xcconfig target/Voice.xcconfig
