# Releasing the desktop app

The release rules are in the root `CLAUDE.md` ("Releasing"). This file is the recipe.

`bun run dist` builds the client, compiles the daemon for this machine and packages the shell into `apps/desktop/release`. A `v*` tag does the same on GitHub Actions into a draft release. macOS is Apple silicon only (`minimumSystemVersion` 26.0; the Intel Macs that reach 26 stop there, since 27 is Apple silicon only). Linux is x64 and arm64 as AppImage, deb and rpm ([LINUX.md](LINUX.md)).

## Tag and publish

Tag with `git tag -a v<version> -F <notes-file> --cleanup=verbatim`. Without that flag git strips every `##` line as a comment; a lightweight tag has no notes at all. The `draft` job copies the notes from the tag.

The `gate` job reads the `ci.yml` run of the tagged commit on main and stops the release unless it passed, so tag only after CI is green. Only the native checks (`native.yml`: Rust, Swift, computer use) run again on the tag, all of them, since that CI run skipped those whose paths did not change. `publish` publishes the draft once they and every build pass: as a prerelease for a tag with a `-`, otherwise as Latest unless a newer version already is. It runs one release at a time (`concurrency: release-publish`), so two tags cannot set Latest out of order. It never tries the built daemon. The workflow's token reads only; `draft`, the platform builds and `publish` ask for `contents: write` themselves.

The `client` job builds the page once, and every platform build takes it as an artifact. The platform builds start beside `client`: each compiles the daemon and the main process first and waits for the artifact only before electron-builder (`.github/actions/client-artifact`), failing at once when `client` ends without one.

- The app shows the notes in About and the update toast. Empty notes read "No notes for this version." until filled in.
- A draft's tag already appears in `releases.atom`.
- A person's update track (Settings, About) sets `allowPrerelease`: Stable reads the Latest release, Pre-release the newest entry of any kind. Until they choose, a build with a `-` in its version follows Pre-release. The notes follow the same choice, and Stable also keeps the notes of a beta that is still running.
- electron-updater reads `https://github.com/basmilius/ruimte/releases.atom`, which GitHub caches for a few minutes. Wait before suspecting the updater.

When a published release fails to start, run `Contents/Resources/bin/ruimte` from the arm64 zip with a temporary `RUIMTE_HOME` and another port, wait for `/health`, open a socket with `?protocol=N` and `Authorization: Bearer <local.key>` (the daemon never takes the local secret from a URL) and check that `endpoint.info` carries `protocol`. A client refuses a machine without it.

## Secrets in CI

`release.yml` stops before building, leaving the draft, when one of these is empty:

| Secret             | What it is                                      |
| ------------------ | ----------------------------------------------- |
| `CSC_LINK`         | the Developer ID certificate as a base64 `.p12` |
| `CSC_KEY_PASSWORD` | the password of that `.p12`                     |
| `APPLE_API_KEY_P8` | the contents of the `.p8`, newlines and all     |
| `APPLE_API_KEY_ID` | the key id                                      |
| `APPLE_API_ISSUER` | the issuer id                                   |

Export certificate and private key from Keychain Access, then `base64 -i cert.p12 | pbcopy`. The workflow writes the `.p8` under `RUNNER_TEMP` for the job and removes it afterward. It creates the draft before electron-builder starts, since two artifacts finishing together would otherwise each create a release and one upload would vanish silently.

- `MAC verification failed during PKCS12 import (wrong password?)`: OpenSSL 3 wrote ciphers `security import` cannot read. Rebuild with `-legacy -macalg sha1 -certpbe pbeWithSHA1And3-KeyTripleDES-CBC -keypbe pbeWithSHA1And3-KeyTripleDES-CBC`.
- `SecKeychainUnlock: The user name or passphrase you entered is not correct`: electron-builder is older than 26.16.1 again (electron-builder#10172). The manifest pins `^26.16.1`.

`OBSERVATORY_UPLOAD_TOKEN` is an upload token of the Ruimte product on Observatory (`ingest.bmnw.nl`). The `error-tracking` job reports the deploy of `ruimte@<version>` after publishing and may fail without holding up the release. The same token uploads the client's hidden source maps through `.github/actions/client-source-maps`, which then deletes them; without it the maps are only deleted. In a release the debug ids go in before the `client` artifact and the upload follows it, so the maps ride along in the artifact and electron-builder's filter leaves them out. It also uploads each compiled daemon's source map through `.github/actions/daemon-source-map`; the map is kept beside the binary's folder, never in it. electron-builder ships no `.map`. `RUIMTE_TELEMETRY=1` turns crash reports on, stamped into the daemon by the compile steps (`apps/server/README.md`, "Crash reports"), into the shell by `build:main` and into the page by the client build.

A native shell crash arrives as a minidump without Electron's symbols, which are too large for Observatory. Symbolicate a recurring one locally with its Electron version's symbols.

## Station and bench

After `release.yml` publishes a Latest release it dispatches `station.yml` and `bench.yml` for that tag (by hand: `gh workflow run station.yml -f version=0.2.0`). Each builds the tag, uploads maps under `ruimte@<version>` and deploys; `.assetsignore` keeps maps out. A push, a prerelease or an older line published by hand deploys neither.

## npm

A published release puts `ruimte`, its four platform packages (`darwin-arm64`, `linux-x64`, `linux-arm64` and `win32-x64`) and `@ruimte/extension` on npm at the app version. `@ruimte/extension` holds the types of the extension API from `packages/extension`, and a project from `ruimte extension create` starts on the version of the Ruimte that made it. Shared libraries come from Adecore; this repository publishes none.

`npm.yml` runs on `release: published`, on the dispatch from `release.yml`, or by hand for an existing tag (`gh workflow run npm.yml -f version=0.2.0`). With `release_run` it publishes the daemons that run compiled (artifacts kept 7 days). Without it, it compiles `darwin-arm64` on macOS and `linux-x64`, `linux-arm64` and `win32-x64` on Ubuntu. `packages/npm/scripts/build.ts` prepares the packages; `publish.ts` publishes the platform binaries and `@ruimte/extension` before the launcher, refuses when one of them is missing or at another version, skips versions already on npm and tags prereleases `next`. A macOS binary must compile on macOS, or `codesign` leaves it with a signature that is killed at launch.

There is no npm token. Every package uses Trusted Publishing (npmjs.com, Settings, Trusted publishing): GitHub Actions, owner `basmilius`, repository `ruimte`, workflow `npm.yml`, environment `npm`. npm offers that only for an existing package, so publish a new package's `0.0.0` placeholder once by hand, then have npm trust the workflow (`npm trust` needs npm 11.10 or newer). The placeholders are in `packages/npm/placeholders`, one folder per package: the platforms, and `extension` for `@ruimte/extension`.

```sh
npm login
npm publish --access public packages/npm/placeholders/<name>
npm trust github @ruimte/<name> --file npm.yml --repo basmilius/ruimte --env npm --allow-publish
```

Try the packages without publishing:

```sh
RUIMTE_VERSION=0.0.0-local bun apps/server/scripts/compile.ts --target darwin-arm64 --outdir /tmp/npm/binaries/darwin-arm64
bun packages/npm/scripts/build.ts --version 0.0.0-local --binaries /tmp/npm/binaries --out /tmp/npm/out --only darwin-arm64
bun packages/npm/scripts/publish.ts --out /tmp/npm/out --dry-run    # wants every platform the launcher names
```

`bun run test:package` runs the first two and `node <launcher> --version`. It is part of `test:integration` and a separate CI job.

## Windows

Shipped unsigned from the first release after `WINDOWS_RELEASE` went on ([WINDOWS.md](WINDOWS.md)). The `windows` job runs only when the repository variable `WINDOWS_RELEASE` is `true`. On `windows-latest` (NSIS needs Windows), `electron-builder --win --x64 --publish always` uploads `Ruimte-<version>-x64-setup.exe`, its blockmap, `latest.yml` and a zip. `publish` waits for it, so a failed Windows build keeps the release a draft. `after-pack.cjs` refuses a package without `bin/ruimte.exe`, `bin/native/adecore-database.exe` and `bin/native/rg.exe`. `/download/windows` on the site points at the latest installer.

Without the variable, `build.ts --skip win32-x64` leaves `@ruimte/win32-x64` out of npm. With the variable off the launcher still names the package, so a machine on Windows gets npm's missing-package message.

The build is unsigned (SmartScreen warns). electron-updater checks a signature only when `app-update.yml` names a `publisherName`, which electron-builder writes only for a signed build, so an unsigned app takes an unsigned update and the feed's sha512 is the only check (tried on the PC). A build with a publisher refuses an unsigned update with `ERR_UPDATER_INVALID_SIGNATURE`: once signing starts it cannot stop. `WINDOWS_RELEASE` is on, so every release carries `latest.yml`. Signing waits on Bas: an OV or EV certificate (`WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD`, or a hardware token), or a cloud signing service with a step where the `windows` job marks it.

## Build caches

CI's `packaged (macOS)`, the macOS release and the macOS npm build share native caches through `.github/actions/cache-native-builds`. CI on `main` fills them; a tag can restore `main`'s caches but not another tag's. Rust caches dependencies, and a helper's binary is reused only when its sources, Cargo files, macOS and Rust toolchain all match. A Swift product is reused only when sources, manifests, build scripts, macOS, Xcode and SDK all match. The daemon and the computer use app always build with the release version.

## Icon

`assets/AppIcon.icon` is the only source. `bun run --cwd apps/desktop icon` renders `assets/AppIcon.export` with Icon Composer's `ictool`, copies what the client, Station, the bench and the iPhone app show of it (`apps/desktop/scripts/icon-images.ts`), packs the Windows icon and compiles the document with `actool` into `apps/desktop/build/icon`: `Assets.car` (what macOS 26 reads, with light, dark, tinted and clear) and `AppIcon.icns` (256px at most for a 26.0 target). Both are committed, because a release runner may have Xcode older than 26. Rerun after changing the document. `electron-builder.yml` points `mac.icon` at the icns, copies the catalog with `mac.extraResources` and sets `CFBundleIconName` in `mac.extendInfo`.

## ripgrep

Every build carries ripgrep for the search in files, in `native/` beside the daemon with its license. `apps/server/scripts/ripgrep.ts` pins the version and the SHA-256 of each platform's archive. `compile.ts` downloads the archive from ripgrep's GitHub release and stops when the hash differs, so the desktop app and the npm packages get the same binary. The daemon never downloads it. For a bump, change the version, hash every archive again and check `ripgrep.LICENSE`, which also holds the license of the PCRE2 inside it.

## Signing

A Developer ID Application certificate in the login keychain is enough. The app uses the hardened runtime and `build/entitlements.mac.plist`: JIT, and the microphone. `build/sign.cjs` gives the daemon `build/entitlements.daemon.plist`, which also turns off library validation, since what it runs as Bun (language servers, extensions) loads native addons signed by others. `mac.binaries` names the daemon and helpers such as ripgrep; one that is missing there can stay unsigned, and Apple then refuses notarization.

The computer use helper in `Contents/Helpers` (`apps/computer-use/README.md`) is signed through `build/sign.cjs` with the empty `apps/computer-use/Resources/entitlements.plist`. Expect `flags=0x10000(runtime)`, a `Timestamp` and no entitlements:

```sh
codesign -dv --entitlements - "apps/desktop/release/mac-arm64/Ruimte.app/Contents/Helpers/Ruimte Computer Use.app"
```

Check a build:

```sh
codesign --verify --deep --strict --verbose=2 apps/desktop/release/mac-arm64/Ruimte.app
codesign -dv --entitlements - apps/desktop/release/mac-arm64/Ruimte.app/Contents/Resources/bin/ruimte
spctl -a -vvv -t exec apps/desktop/release/mac-arm64/Ruimte.app
```

The daemon shows `flags=0x10000(runtime)`, a `Timestamp` and three entitlements: `allow-jit`, `disable-library-validation` and `com.apple.security.device.audio-input`, the last because macOS attributes a microphone request from a Ruimte terminal to the daemon. Before notarization `spctl` answers `rejected / source=Unnotarized Developer ID`.

## Notarization

Create an App Store Connect API key (Users and Access, Integrations, App Store Connect API, Developer role); the `.p8` downloads once.

```sh
export APPLE_API_KEY=~/keys/AuthKey_XXXXXXXXXX.p8
export APPLE_API_KEY_ID=XXXXXXXXXX
export APPLE_API_ISSUER=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
bun run dist -- -c.mac.notarize=true
```

`xcrun stapler validate` on the `.app` and a clean `spctl` confirm it. `spctl` rejects the DMG (`source=no usable signature`) because the ticket is stapled to the app inside; macOS opens it without a warning. Never notarize the DMG: that changes its bytes after `latest-mac.yml` recorded their hash.
