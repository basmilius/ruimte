# Agent browsers

`browser_run` runs steps in headless browsers an AI chat starts for its own work, and a person watches the pages on a card in that chat. It has nothing to do with a browser node (`../browser`) or its profile in `$RUIMTE_HOME/browser`.

- The tool and its `guide` topic: `../tools/browser-tools.ts`. What a step accepts: `packages/actions/src/catalog/browser-steps.ts`, which also writes that part of the guide. The wire: `packages/contracts/src/browser-run.ts`, area `../handlers/browser-runs.ts`.
- Only an AI chat gets the tool, and only while the machine's `agentsUseBrowsers` is on. Turning it off ends every session.
- A session is a page per name (`chrome`, `firefox@390x844`), each with cookies of its own, and one process per browser those names ask for. A browser that crashes takes only its own pages along while another one still runs. A browser this machine does not have gives its pages the state `missing`, and the others go on. It belongs to the chat that opened it. It ends with a `close` step once every page of that call got there, ten minutes after the last call, with its chat, when a person stops it and with the daemon. The agent's next call says which (`ENDINGS`).
- Limits: 2 sessions per agent, 6 pages per session, 12 per machine, 20 steps per call.
- The steps run apart from the call that brought them (`run-page.ts`). A call answers within `CALL_BUDGET_MS` (45 s), since agent CLIs end an MCP call after about a minute. What is not through then answers `waiting` and goes on, and a call with only `session` picks it up.
- A page stops at its first failed step, and the other pages go on. An answer carries what differs between pages, not the same outline once per page (`outlines.ts`).
- A driver only translates (`page-driver.ts`). Locators, waiting, checks and time limits sit above it (`page-script.ts`, `step-runner.ts`), so a step means the same in every browser. Another browser is another `BrowserEngine` beside `chrome/`, `firefox/` and `webkit/`, and a row in `browsers.integration.test.ts`.
- A look that outlives its time goes on behind the next step, so one that moves the pointer or changes the page asks `over` first (`StepRunner.poll`).

## The processes

- `browser-process.ts` starts and ends every one of them, each on a throwaway profile of its own.
- Chrome runs with a throwaway profile under `$RUIMTE_HOME/browser-runs/<session>` and is driven over `--remote-debugging-pipe`, so no port of it is open. Never use `Bun.WebView` here: its Chrome shares one profile for the whole daemon.
- On macOS and Linux a `/bin/sh` watchdog holds a pipe of the daemon. When that closes, however the daemon went, it ends the browser's process group and removes the profile. `clearLeftovers` does the same at the next start. Windows has no watchdog, and there the next start only removes the profiles: a browser that outlived a killed daemon keeps running until a person ends it.
- Firefox is driven over WebDriver BiDi, which only comes as a port on loopback. That port stays in `reservedPorts` for as long as Firefox runs, so no page reaches it. A Firefox from snap cannot read a profile in a hidden folder and never comes up.
- WebKit is a helper of ours on macOS (`apps/webkit-pages`), in `native/` of a build and in `apps/webkit-pages/.build` in a checkout.

## Addresses

- This machine and its network are free. Below Full access the first public address raises one card for the session, whether `url`, a step, a link, a redirect or a script led there. A no holds for the session too. The mode is read at every request.
- Two layers hold this, and both have to stay. `AddressGate.request` keeps each request of the browser waiting while the card is up. `AddressGate.connect` sits in the SOCKS proxy every connection goes through (`../visuals/socks-proxy.ts`). It resolves the name itself and connects only to the addresses it checked, so a name that answers differently a moment later, or a socket the first layer never saw, reaches nothing.
- What Chrome fetches by itself (updates, its search engine) goes to a proxy that refuses everything, since only the contexts of the pages get the session's proxy. The little that still comes from a page's context raises no card (`BROWSER_OWN`).
- A name counts as public as soon as one of its addresses is.
- A port Ruimte listens on is refused in every mode.
- WebKit connects to loopback past any proxy, so `connect` never hears of it. There the helper blocks `closedPorts` with a content rule list, brought up to date before every load and input, and asks the gate about each document. Public addresses do go through the proxy. WebKit cannot hold a request that is no document while the card is up, so each of its pages has a proxy of its own that holds the connection instead.
- A card holds the chat at `needs-you` and wakes nobody: the call that waits goes on by itself.

## The picture

- A page is filmed from its first viewer until the last one leaves, once per width (`films.ts`). Without a viewer nothing is captured, and a film never holds up a step. The pictures travel as binary `browserRun.frame` frames, are never stored or logged and have no address under `/live-stream`.
- `streamingAllowed` turns off the picture, not the card: steps, pause and stop keep working.
- What the card says about each step the client reads from the stored tool calls. A card leaves out the text its own calls typed, while a later card can show it, for example in a `wait` for that text. `address` on the wire carries no query, since that may hold a token.

## Tests

The rules are tested on `FakeBrowsers` through `DaemonSeams`. `engines.browser.integration.test.ts` is the one suite that starts real browsers, each through the same tests, for what a fake cannot show: the page script, trusted input, the address layers and what is left after a SIGKILL. CI does not run it, so run `bun run test:browsers` before you push a change here, and say in your report which browsers were skipped. Processes end differently on Linux, so a change to `browser-process.ts` is worth a run there too. A browser this machine does not have is skipped, and `RUIMTE_TEST_FIREFOX` names a Firefox outside the usual folders. `chrome/process.integration.test.ts` runs other programs in the place of Chrome, for a browser that never starts.
