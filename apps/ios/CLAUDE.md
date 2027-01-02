# iOS app

Rules for work in `apps/ios`. Setup, signing and how the app is built up are in `README.md`.

## Iterating

Most work here is a tweak Bas looks at on his iPhone. A change compiles in under 30 seconds, so keep what runs around the build as small as the change.

- A tweak to how a screen looks (spacing, color, text, order): format the files you changed, build for the device and install it. Run no tests and render no snapshots. Look at it yourself in the simulator (`ios-check`); Bas looks at it on the iPhone.
- A change to behavior: first run the tests of what changed with `-only-testing:RuimteTests/<Suite>`, then build and install.
- The whole suite runs once, before a push, and without `RUIMTE_DESIGN_SNAPSHOTS`. That takes about two minutes, and over seven with it. Add `-collect-test-diagnostics never` to `xcodebuild`, which otherwise may collect diagnostics for ten minutes after the last test, and read the result from the log (`Executed N tests`, `Test run with N tests`), not from the process ending.
- The design snapshots (`Tests/Design*Snapshots.swift`) draw screens from sample data to PNG files for an agent to look at. They assert nothing and each suite takes about three minutes, so run one only for a new or rebuilt screen, or when Bas asks.
- Agents share `/tmp/ruimte-ios-test-<hash of Package.resolved>` (phone rig) and `/tmp/ruimte-ios-xcode` (device), and `xcodebuild` locks the one it builds in: a second build waits or fails with "database is locked", which says nothing about your change, so run it again. Start a build in the background, so one that waits does not run into a timeout.
- For a device build, review and trust the pinned SwiftTermBuildInfoPlugin in Xcode first. For simulator builds use `apps/ios/ci_scripts/simulator-build.sh` in place of `xcodebuild`.
- A phone that cannot be reached is no blocker: say so and go on.

```sh
xcrun swift-format format -i --configuration apps/ios/.swift-format <files>
xcodebuild -project apps/ios/Ruimte.xcodeproj -scheme Ruimte -configuration Debug \
    -destination 'generic/platform=iOS' -derivedDataPath /tmp/ruimte-ios-xcode \
    -allowProvisioningUpdates build > /tmp/ruimte-ios-device.log 2>&1
xcrun devicectl device install app --device <udid> \
    /tmp/ruimte-ios-xcode/Build/Products/Debug-iphoneos/Ruimte.app
```

`xcrun devicectl list devices` gives the udid. Read the build log through `grep -E "error:|BUILD (SUCCEEDED|FAILED)"`, never whole.

After adding or removing a file, run `xcodegen generate --spec apps/ios/project.yml` before the build.

## In a simulator

`bun run dev:phone` builds the app and opens it in a simulator of its own, signed in to an account, address book, broker and machine that run on this Mac, beside `bun dev` and away from anybody's account. The `ios-check` skill says how to check your work there, and what only a real device shows. The code is in `apps/pulsar-worker/scripts/phone-rig`.

- What it keeps is in `~/.ruimte-dev-phone`. Delete the folder and the simulator together to start over.
- Only a debug build in a simulator with the preference the rig writes signs in there (`App/PhoneRig.swift`).
