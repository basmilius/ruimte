#!/bin/sh
set -eu

# A real bundle lets Ruimte ask for access to this app alone, without granting access to the build tool.
cd "$(dirname "$0")"
bundle="$(mktemp -d)/Computer Use Sample.app"
mkdir -p "$bundle/Contents/MacOS"
cat > "$bundle/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
    <key>CFBundleExecutable</key><string>SequenceForm</string>
    <key>CFBundleIdentifier</key><string>app.ruimte.computer-use.sample</string>
    <key>CFBundleName</key><string>Computer Use Sample</string>
    <key>CFBundlePackageType</key><string>APPL</string>
    <key>CFBundleVersion</key><string>1</string>
</dict>
</plist>
PLIST
swiftc -parse-as-library -swift-version 6 SequenceForm.swift -o "$bundle/Contents/MacOS/SequenceForm"
codesign --sign - "$bundle"
printf '%s\n' "$bundle"
