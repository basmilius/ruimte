# iOS app

Rules for work in `apps/ios`. Setup, signing and how the app is built up are in `README.md`.

## Iterating

Most work here is a tweak Bas looks at on his iPhone. A change compiles in under 30 seconds, so keep what runs around the build as small as the change.

- A tweak to how a screen looks (spacing, color, text, order): format the files you changed, build for the device and install it. Run no tests and render no snapshots; Bas looks at it on the iPhone.
- A change to behavior: first run the tests of what changed with `-only-testing:RuimteTests/<Suite>`, then build and install.
- The whole suite runs once, before a push, and without `RUIMTE_DESIGN_SNAPSHOTS`. That takes about two minutes, and over seven with it.
- The design snapshots (`Tests/Design*Snapshots.swift`) draw screens from sample data to PNG files for an agent to look at. They assert nothing and each suite takes about three minutes, so run one only for a new or rebuilt screen, or when Bas asks.
- Every agent shares `/tmp/ruimte-ios-test` (simulator) and `/tmp/ruimte-ios-xcode` (device), and `xcodebuild` locks the one it builds in. Start a build in the background, so one that waits behind another agent's build does not run into a timeout.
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

## Without an account

`bun run phone-rig <simulator udid>` runs an address book, a broker and a machine of its own on this Mac, so a Debug build in a simulator signs in, works in a throwaway project and gets pushes without anybody's account. Use a simulator you made for it: the rig adds a root certificate there. Install the app, start the rig, then tap "Sign in with GitHub".

- Chats run on the CLIs of this Mac and count on the person's plan.
- `simctl push` starts no notification extension and applies no collapse id, so the rig writes the text and buttons the extension would, and two pushes that replace each other on a phone both show. It delivers no Live Activity push; those are files in `pushes` under the root it prints.
- While a file named `offline` stands in that root, every push fails.
