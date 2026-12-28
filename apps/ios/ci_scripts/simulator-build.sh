#!/bin/sh
set -eu

# Give this build its own SwiftPM trust list. A new plugin or revision still needs review.
profile=$(mktemp -d)
trap 'rm -rf "$profile"' EXIT
security="$profile/Library/org.swift.swiftpm/security"
mkdir -p "$security"
cp "$(dirname "$0")/plugins.json" "$security/"
CFFIXED_USER_HOME="$profile" xcodebuild "$@"
