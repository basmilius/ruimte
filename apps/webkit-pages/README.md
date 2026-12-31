# WebKit pages

The macOS helper that runs pages in WebKit for `browser_run`, without a window anyone sees. The daemon starts one process per session and drives it (`apps/server/src/browser-runs/webkit`). WebKit is part of macOS, so a person installs nothing. The pages match Safari in how they draw and run scripts, but it is not Safari: no extensions, no sign-ins, and the version is that of macOS.

Every macOS build carries the helper, the npm one included. It needs macOS 14 or later.

## Development

`bun scripts/build.ts` builds it where a daemon of this checkout looks for it, which `bun dev` does by itself and which takes Xcode. The tests are `swift test`. What it does to a real page is tested through the daemon, in `apps/server/src/browser-runs/engines.browser.integration.test.ts`. CI does not run that one, so run `bun run test:browsers` after a change here.

## Protocol

`webkit-pages --profile <folder>` reads one JSON object per line on stdin and writes one per line on stdout. The folder holds only the compiled port rules; cookies and storage stay in memory, apart for each page. The process ends when stdin does.

A command is `{ "id": 1, "method": "open", "params": { ... } }` and its answer `{ "id": 1, "result": ... }` or `{ "id": 1, "error": { "code": "...", "message": "..." } }`. Every method but `refuse` takes a `page`, the name the daemon gave it.

| Method | Params | Answer |
| --- | --- | --- |
| `refuse` | `ports` | Once no page can reach these ports of this Mac. Comes before the first `open`, and again when the ports change |
| `open` | `width`, `height`, `proxyPort` | |
| `navigate` | `url` | Once the new document is there |
| `decide` | `decision`, `allow` | Answers a `loads` event |
| `evaluate` | `script` | The value as JSON text, or `null` for none |
| `move`, `click`, `scroll` | `x`, `y`, and `button` with `count`, or `deltaY` | `move` and `click` once the page took them |
| `key` | `key`, `code`, `down`, `modifiers` | Once the page heard it |
| `picture` | `jpeg`, `height` for more than what shows | Base64, one pixel per CSS pixel |
| `close` | | |

An event is `{ "page": "...", "method": "...", "params": { ... } }`: `loads` (a document wants to load and waits for `decide`), `moved` (the address changed), `arrived` (a new document), `dialog`, `said` (a console error or warning, or what a script threw) and `gone` (the page crashed).

## What WebKit does its own way

- **Loopback skips the proxy.** WebKit connects to `localhost`, `127.*` and `[::1]` directly. A content rule list blocks the ports of `refuse` there, and the daemon decides on documents through `loads`.
- **Input is an `NSEvent` handed to the view.** The window never comes forward and the person's own pointer stays put. Every press needs an event number of its own, or WebKit takes it for the click that brings a window forward.
- **WebKit answers input before the page heard it.** The helper waits for the page, or a script right after it would run first.
- **Lists and pickers stay closed.** A `select` or a date field would open a window of macOS that nobody can close here.
- **No WebRTC.** It sends UDP, which no SOCKS proxy carries.
- **Private methods.** A few start with an underscore, such as the one that keeps a covered page running. Each is asked for by name and left out when a macOS no longer has it.
