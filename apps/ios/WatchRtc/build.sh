#!/bin/sh
set -eu

# Builds the WebRTC library of Voice on the watch and turns Voice on for Debug builds in this checkout.
# `Configuration/WatchDebug.xcconfig` reads the file this leaves in `target`; without it the app builds without Voice.
cd "$(dirname "$0")"
rustup target add aarch64-apple-watchos
cargo build --release --locked --target aarch64-apple-watchos
cp ../Watch/Info.plist target/Info.plist
/usr/libexec/PlistBuddy \
    -c "Add :NSMicrophoneUsageDescription string Ruimte uses the microphone while you talk to Voice. The audio goes to OpenAI only during the conversation." \
    -c "Add :UIBackgroundModes array" \
    -c "Add :UIBackgroundModes:0 string audio" \
    -c "Add :UIBackgroundModes:1 string voip" \
    target/Info.plist
cp Voice.xcconfig target/Voice.xcconfig
