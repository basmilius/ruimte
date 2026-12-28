# Computer use

The macOS-only app that lets an agent see and operate another Mac app. Root `CLAUDE.md` says why it is an app and how it ships. It runs in the background (`LSUIElement`), and every command works behind the person's work unless it asks for the front. `cu` is a debugging CLI for the daemon's socket; it is built into the dev app and never ships.

## Build

```sh
bun scripts/build.ts
```

This builds `dist/Ruimte Computer Use Dev.app` (bundle id `app.ruimte.computer-use.dev`) with `cu` inside and `dist/cu` linked beside it. `bun dev` runs the same build before the daemon starts. The dev bundle id keeps a checkout and an installed Ruimte apart in System Settings.

The script signs with the first Apple Development identity in the keychain (`security find-identity -v -p codesigning`), with the hardened runtime and the empty entitlements in `Resources/entitlements.plist`. A stable identity keeps the grants across rebuilds. Without one it signs ad hoc and says so, and macOS asks for the grants again after every build. `--identity <name|hash|->` or `RUIMTE_COMPUTER_USE_IDENTITY` picks another identity; `-` signs ad hoc.

### In Ruimte.app

`apps/server/scripts/compile.ts` builds `--variant release` (`Ruimte Computer Use.app`, `app.ruimte.computer-use`) into `apps/server/dist/mac-<arch>/Helpers`, which electron-builder copies to `Ruimte.app/Contents/Helpers` so codesign treats it as nested code. `apps/desktop/build/sign.cjs` signs it with the app's Developer ID and `Resources/entitlements.plist`, not the shell's JIT entitlements. The daemon finds it at `../../Helpers/Ruimte Computer Use.app` from `Contents/Resources/bin/ruimte`. A daemon from npm has no helper.

## Launch and authentication

The daemon starts the helper with its home:

```sh
open -g "<path>/Ruimte Computer Use.app" --args --home "$RUIMTE_HOME"
```

Without `--home` the helper takes `~/.ruimte`, or `~/.ruimte-dev` for the dev app. macOS runs one instance per bundle id, so a helper serving another home must quit first. Enabling computer use or starting a daemon with it enabled starts the helper. It stays running between commands, even after the cursor session ends. The daemon asks it to quit on disable or shutdown.

Its files sit under `$RUIMTE_HOME/computer-use/` (mode `0700`):

```
agent.sock        the socket, mode 0600
overlay.json      the words of the overlay, written by the daemon
moved-windows.json where the windows on the screen for agents stood
screenshots/      window captures; one older than an hour goes at the next capture
```

A connection carries one request: the client writes one JSON object and half-closes, the helper answers one object and closes. `Request` in `Sources/ComputerUseCore/Wire.swift` holds `command`, its fields, and `secret`, the content of `$RUIMTE_HOME/local.key`.

- The helper accepts a connection only from a process of the same user.
- It accepts a request only when `secret` matches `local.key`, read again per request and compared in constant time. A request without it gets a `home-refused` failure (its message starts with `refused:`) before anything else is read.
- The reply is `{"ok": true, "result": {...}}` or `{"ok": false, "error": "...", "code": "..."}`. `code` appears only for refusals a caller branches on (`paused`, `taken-over`, `stopped`, `needs-front`, `desktop-changed`, `desktop-unavailable`, `timeout`).

The commands are those `cu` sends, with field names in `Wire.swift`. `doctor` also takes `grant` (`accessibility` or `screenRecording`) to ask macOS for one grant without opening the pane; `cu` has no flag for it.

The daemon reads `doctor.desktop` before listing or operating apps. Its token changes when the helper starts or observes a lock, unlock or user switch. The daemon echoes it as `desktopToken` so a request that spent time waiting for permission or connecting to the socket cannot cross that change. The token grants no access. Older helpers omit `desktop` and cannot provide this check. Commands for an app also carry an absolute `deadlineMs` in Unix milliseconds.

`film` is the one command that keeps its connection open. It needs `agent`, `width` and a `film` name of the caller's own, and answers with the magic `RCUF` and a version, then messages of a kind (1 byte), a length (4 bytes, big-endian) and a payload: what is known of the window as JSON, an H.264 access unit in Annex-B behind the header of a live stream frame, or nothing at all (`FilmWire.swift`). Closing the connection ends it, which the helper notices by a message it writes at least twice a second. `film-key` with the same `film` asks for a key frame. A refusal is JSON as for any other command.

To check the real socket on an unlocked Mac, build the dev helper and run this from the repository root. The test starts two successive copies with a temporary home. It sends no input and requests no screenshots or permissions.

```sh
RUIMTE_COMPUTER_USE_TEST_APP="$PWD/apps/computer-use/dist/Ruimte Computer Use Dev.app" bun run test:devices ./apps/server/src/computer/desktop-session.device.integration.test.ts
```

### Agents side by side

`agent` names whose session a command is about: any text that stays the same for that agent. Each agent has a session of its own (`Agent.swift`) with its own cursor, window references, handles and pause, so a call of one never outdates what another saw. `name` and `color` (`#rrggbb`) are the chat and the project it belongs to. Commands without `agent`, as from `cu`, share one session. The caller keeps two agents out of the same app; the helper does not.

The commands of one agent run one at a time, in order. Agents do not wait for each other, except for the front: an action with `front` has the pointer, the keyboard and the focus, so it runs alone (`FrontGate`). `wait` only reads and may take two minutes, so it runs beside the queue; a pause, take-over or stop cancels it too. Every state carries `instance`, a UUID per helper run, because handles restart at 0 after a restart.

The daemon writes the overlay's words to `overlay.json`, reread at every action; English defaults are in `Sources/ComputerUseCore/OverlayConfig.swift`.

### Presence

The daemon tells the helper what it cannot see itself:

```json
{ "command": "presence", "state": "think", "step": "Step 12 · Reading the inbox", "secret": "..." }
```

`state` is `think`, `waiting`, `permission`, `error`, `done` or `end`. Optional `step` replaces the menu's step line. The reply is `{"session": true, "shown": "<state on screen>", "mode": "running|paused|takenOver"}`.

`think`, `waiting`, `permission` and `error` start a session when none runs and are refused after a stop. `done` ends the session once its cursor faded; `"ends": true` makes any state do that after three seconds. `end` ends it at once, also paused or taken over, without the checkmark. Without a session, `done` and `end` answer `{"session": false, "shown": null}`.

### The view in Ruimte

`view` with `agent` and `width` answers how the window that agent works in looks now, for the card in its chat:

```json
{
    "state": "live",
    "image": "<base64 JPEG>",
    "stamp": "9f2c...",
    "width": 1020,
    "height": 640,
    "scale": 1,
    "still": false,
    "agentScreen": true,
    "title": "Inbox",
    "cursor": { "x": 0.42, "y": 0.31, "state": "click" }
}
```

`cursor` is a fraction of the picture and absent while the cursor stands outside it. A caller that sends the last `stamp` as `since` gets no `image` when nothing changed. `scale` is how many pixels of the picture one point of the window takes. `still` says the app draws nothing new, as Chromium on a hidden Space, and `agentScreen` that the window is on the screen for agents. `state` is `none` without a window or a session and `locked` while the desktop is unavailable.

Nothing is captured unless somebody asks. `view` goes past the queue of the agent and does not keep its session alive. `icon` with a bundle id as `app` answers the app's icon as a base64 PNG in `image`, or null.

### The screen for agents

`open` with `agentScreen` sends an app it starts to a display without a panel (`AgentScreen.swift`, made in `Sources/VirtualDisplay` from private classes of CoreGraphics). Windows there stay visible to macOS while the person changes Space, so Chromium goes on drawing. `to-agent-screen` with `agent` sends the window that agent works in, and `close-agent-screen` brings all of them back. A failure has the code `agent-screen`; for `open` it is only a `note`, and the window stays with the person.

- One display of 1920 by 1080 serves every agent. It exists from the first window until three seconds after the last one left.
- It hangs off the bottom right corner of the rightmost screen, so the pointer does not slide onto it. The helper names the place of every real screen in the same change, and takes the display away again when one of them moved.
- An app pulls a window that sticks out past the edge of a screen back in whenever a screen comes or goes. The helper leaves it there: putting it back shows as a second jump, which is worse than the new place.
- A later window of an app the agent started follows. macOS opens it on the person's screen first, so it shows there for a moment.
- `moved-windows.json` holds where each window stood, written before it moves. A helper that starts puts back what an earlier run left. A window goes home when the session of its agent ends, at a take-over, when the person brings the app forward and when the helper quits. An app that hangs keeps its window there, and the helper tries again every five seconds.
- `doctor` answers `agentScreen` with `available` and a `problem`: `shared-spaces` while "Displays have separate Spaces" is off, or `unsupported` when macOS lacks the classes.

## Grant the permissions

Run `cu doctor`. It asks macOS for what is missing and opens System Settings.

1. In Privacy & Security > Accessibility, turn on **Ruimte Computer Use Dev**. If it is missing, click +, pick `dist/Ruimte Computer Use Dev.app` and turn it on.
2. In Privacy & Security > Screen & System Audio Recording, do the same.
3. Run `cu quit`, since Screen Recording applies only to a fresh launch.
4. Run `cu doctor --no-prompt` and check that `ready` is `true` (it exits 0 either way).

## Usage

`cu` presents its home's `local.key`, so a daemon must have run once for that home. The first command starts the app with `open`, and `cu quit` stops it. `RUIMTE_COMPUTER_USE_APP` points it at another app, such as the one in a packaged Ruimte.

```
cu doctor [--no-prompt]                  check Accessibility and Screen Recording;
                                         without --no-prompt it asks macOS for what is missing
cu apps                                  list running apps with name, bundle id, bundle file name
                                         (bundleName), pid, frontmost
cu open <app>                            launch an app, or unhide it; --front brings it forward
cu state <app> [--find T] [--within N]   accessibility tree of the key window, plus a PNG of it
cu click <app> --element N [--count 2] [--button right]
cu click <app> --x PX --y PX [--count 2] [--button right]
cu scroll <app> (--element N | --x PX --y PX) --direction up|down|left|right [--pages N]
cu type <app> [--element N] <text>       type text into the focused element, or element N focused first
cu key <app> [--element N] <combo>...    press keys: cmd+n, return, escape, tab, shift+tab, up
cu set-value <app> --element N <value>   set the AXValue of element N
cu drag <app> (--from N | --from-x PX --from-y PX) (--to N | --to-x PX --to-y PX)
cu read <app> --element N                every text of element N whole, with its role and frame
cu wait <app> (--for T | --gone T | --element N --value V) [--timeout S]
                                         read the app until the condition holds (10 s, at most 110 s)
cu menu <app>                            list the menu bar with indices
cu menu <app> <index | "File > Save">    run a menu item
cu presence <state> [--step T]           think, waiting, permission, error, done or end
cu pause | resume | stop                 what the items of the menu bar item do
cu quit                                  stop the agent
cu render sheet|<state>                  development: the overlay as PNGs, see below
```

Every command takes `--home <dir>` (default `RUIMTE_HOME`, else the app's default). Every command that reads or operates an app takes `--front`. Options for `state`, and for every action with `--state`:

```
--front            bring the app to the front and use the real pointer and keyboard (see below)
--state            after the action, wait until the UI settles and answer with a new state
--text             print the tree (or menu) as plain text instead of JSON
--no-screenshot    --max-depth N (60)    --max-elements N (500)    --max-text N (100)
```

`<app>` is a name (localized like `Rekenmachine`, or the bundle file name like `Calculator`), a bundle id or a pid from `cu apps`.

Output is JSON on stdout. On failure the exit code is 1, stdout holds `{"error": "..."}` and stderr repeats it. Put `--` before text that starts with `--`: `cu type TextEdit -- --flag`.

### A typical loop

```sh
cu open TextEdit
cu state TextEdit --text                      # read the tree, look at the screenshot
cu click TextEdit --element 2                 # focus the text area
cu type TextEdit "Hello"
cu menu TextEdit "File > Save" --front --state --text # save goes to the window, which needs the front
```

With `--state`, an action waits until the tree is the same three polls in a row (120 ms apart, 3 seconds at most) and returns it under `state`, with `settled` saying whether it settled.

### `state`

One line per meaningful element: controls, anything with a title, value or description, and landmarks (windows, sheets, scroll areas, web areas, tables, lists, open menus). Plain containers drop out and their children move up.

```
[0] Window:StandardWindow "Untitled 2" (292,161 586x488)
  [1] ScrollArea (292,229 586x420)
    [2] TextArea value="1\n2\n3…"(cut: 1091 chars) id="First Text View" (292,261 586x382) focused
  [26] Sheet "save" id="save-panel" (391,296 388x218)
    [36] Button "Save" id="OKButton" (679,469 81x26)
```

- `[N]` is the handle for `--element`, stable for the same element and never reused until `instance` changes. Within the same window a handle of the state before the last still works while its element answers, or, when the app made a new object for it, while the last state lists exactly one element with the same role, label and identifier. A change of window discards old handles and screenshot coordinates.
- Frames are screen points, top-left origin of the main display. A mouse event on an `offscreen` element is refused until `scroll --element` brings it in.
- The tree stops at 500 elements and 60 levels by default (`truncated` says why). `--find T` reads up to 5000 elements and keeps matches with their ancestors. `--within N` lists only element `N`.
- `screenshot.path` is a PNG of the window alone, at most 1280 px wide, without other apps or the overlay. Map a pixel with `screenX = origin.x + px / scale`.
- For Chromium and Electron the helper sets `AXManualAccessibility`, and `AXEnhancedUserInterface` when the tree stays nearly empty.

### Background and front

Without `--front`, a command never activates the app, moves the real pointer or posts to the system event stream. The app in front keeps the focus and the person's keys.

- `click --element` uses `AXPress`, `AXFocused` for a field without a press, or `AXShowMenu` for `--button right`. Where the app takes none of these, and for a double click, the click goes to the window itself (`WindowInput.swift`): mouse events stamped with the number of the window reach it behind other windows and on a hidden Space, and the real pointer stays where it is. The app hears first that the window is active, since a view of its own otherwise takes the click as the one that activates the app, and afterwards that it no longer is. The app in front hears neither. macOS does not confirm such a click, so `note` says it was sent and the helper never sends a second one.
- `drag` within one window goes the same way. In a web page it needs the front, since the page sees the moves without the button held.
- `type` and `key` refocus the element (`KeyAim.swift`), raise its window with `AXMain`, and post keys to the app's process (`CGEvent.postToPid`), one character every 40 ms. `note` says when the focused value did not change. A native text field outside a web area gets text without a newline or tab in one write of `AXSelectedText` instead (`method` says which), once its value shows the write landed.
- A background input checks the original window and focus again after the cursor moves and before each character or key combination. A change of field interrupts the remaining input. For example, when Tab moves to another field, inspect it before sending more text. Already sent keys cannot be withdrawn.
- `scroll --element` uses page actions or the scroll bar's value, and in Chromium `AXScrollToVisible` (about half a page per step).
- `open` starts an app without activating it. The read commands and `menu` work as in front.
- When the operated app comes forward by itself during an action or a launch (Chromium, Electron and Safari do), the app the person had in front goes back there, unless they clicked or pressed a key in the half second before: that switch is theirs and takes over. When macOS refuses to put the person's app back, the helper logs it and the operated app stays in front. That holds the session as a take-over does, with code `taken-over` and an error that says macOS kept the app in front. During the ten seconds a launch may bring its app forward, nothing takes over, and the action's `note` says so instead.

A key combo with cmd that is a shortcut in the app's menu presses that menu item instead, since keys posted to an app behind the person's work never reach its menu's shortcuts; `menu` names the items.

A click or right click by pixel presses the smallest element of the last state around the point that takes `AXPress` or `AXShowMenu`, and goes to the window when there is none; the app's own hit test is not asked, since an app behind others answers it with its menu bar.

These need the front and are refused with `code` `needs-front`, never done in front on the helper's own: a click in an open menu or a popover that takes no press, a drag in a web page or out of its window, a scroll by pixel or of an area without accessibility scrolling, keys, a menu or a drag for a minimized window or one on another Space, and select all, cut, copy, paste, undo and redo by key or menu. Menu items that go to the focused view (save, export, print) do nothing in the background, and `note` says so.

With `--front` the app comes forward where an action needs it (a minimized window is restored first), keys go through the system event stream, and mouse events use the real pointer and put it back.

### Other Spaces

The helper keeps the windows of an app it works in from the moment they appear (`WindowKeeper.swift`), since accessibility stops listing a window once its Space is hidden while its element goes on answering. A state, `read`, `click`, `scroll` and `set-value` work there, and a screenshot too. A window that was on a hidden Space before the helper first saw the app is found by its accessibility number, which works only when some program read it out before; otherwise the person has to show it once.

An agent stays with its window when the person switches Space, also when the app names a window on the visible Space as its key one. Pixels stay valid as long as the window has the same number, place and size. Chromium and Electron draw nothing new on a hidden Space, and `note` says that the picture may be old.

### Private functions

Everything macOS has no header for sits in `PrivateAPI.swift`, looked up once at the start. A missing function takes away only what needs it, and the click then answers `needs-front`. `cu doctor` lists each under `privateAPI`, which is the first thing to read after a macOS update.

### An app that hangs

Before a command the helper asks the app one thing away from the main thread. An app that does not answer within 1.5 seconds fails the command there, so the other agents do not wait for it. A press runs off the main thread as well, since one that opens a modal answers only after that time.

### Actions

Every result has `target`: the role, label, identifier and window acted on.

- Before a mouse event on an element, the helper hit-tests the point and refuses unless it finds that element or a descendant. `click --x --y` is refused when another app's window covers the point.
- `type` takes at most 500 characters and `key` at most 50 combos per call, refused before anything is typed.
- `set-value` registers for value changes before the write and reads back immediately. A notification from the watched element wakes the reader. Only a matching value confirms the write. The helper also checks every 100 ms for up to a second if notifications are missing. It never repeats the write.
- `drag` releases the button also when the person interrupts. Only its start is hit-tested.
- `wait` by value uses the same notification mechanism with a 250 ms fallback. Waiting for text to appear or disappear still polls the window every 250 ms. Both return the final state or a reading error.

### Guarded form entry

The agent can use `computer_sequence` for several known text values in one visible window. This is an agent tool, separate from the commands of the debugging CLI. The helper advertises support in `doctor`. The usual per-app grants and session controls apply.

1. Call `computer_state` with `app` and `no_screenshot: true`, without `find`, `within` or `front`. An eligible window returns a `sequence` row with a single-use reference and the eligible element numbers. Use individual actions if the row is absent.
2. Send the reference, the same app and one to five distinct fields. Each value may have up to 500 UTF-16 code units and no control characters. A step sets a value directly. No step presses Return, submits a form or brings an app forward.

```json
{
    "app": "Computer Use Sample",
    "reference": "<reference from the sequence row>",
    "steps": [
        { "element": 2, "value": "Leiden" },
        { "element": 4, "value": "Breestraat" },
        { "element": 6, "value": "1" }
    ]
}
```

The reference expires after two minutes or when the session, turn, grant or inspected state changes. The daemon holds the Mac for the sequence and checks the caller, app, process, grants and time remaining before each step. The helper checks the original window and field again, including its initial value, availability and any accessible dialog. Each helper token works once. The entire call has 45 seconds. A pause, stop, takeover, unexpected dialog, Space switch or unconfirmed write ends the sequence. An AX write already sent cannot be retracted.

The reply gives the element numbers confirmed, possibly written but unconfirmed, and skipped. A safe final read shows changes against the last tree the agent saw, without a picture. If the read fails, the individual confirmations still stand. Inspect uncertain fields before deciding what to do next. Apps with custom dialogs that expose no accessibility signal require particular care.

### Manual comparison

Build the disposable sample with `sh Fixtures/build-form.sh` from this folder. It prints a temporary app path and does not launch anything. Open it for the joint test, allow it for this turn and reset between trials. Only the sample's three fields are written. It has no submit action.

- Use a new unsaved TextEdit document for one field. Compare the direct write with a read of the same element.
- In Computer Use Sample, read the current field numbers and enter the example values. Check the three actual values and the sample's write counts of 1, 1, 1.
- With the dialog option checked, the sheet must open at Street. Number must remain empty. Check counts of 1, 1, 0 and the report of the skipped field. Dismiss and reset manually.
- Separately, switch to another full-screen app after reading the sample. Verify a direct read and a single eligible native write without focus or Space changes. A sequence must stop on the switch. Repeat with a minimized window, another window of the same app and Ruimte Dev.

Set `RUIMTE_COMPUTER_TIMINGS=1` on the dev daemon to print one local line per computer tool with milliseconds, helper requests, text bytes and image count. It omits app names, field values, errors, paths and images. Measure model turns and end-to-end time separately. For a freshly launched helper, `RUIMTE_COMPUTER_OBSERVER=0` uses polling alone and `RUIMTE_COMPUTER_SEQUENCE=0` disables the new tool independently. Compare single actions with screenshots, AX-only actions with polling and with notifications, single actions with only a final state, and the sequence. Use the same initial conditions and verify results before comparing median and p95.

### Menus

`cu menu <app>` lists the menu bar as an indented tree with shortcuts, `checked`, `disabled`, and `>` for a submenu. The system menu's items are left out. `cu menu <app> 25` runs item 25 of the last listing. `cu menu <app> "File > Save As"` matches titles case-insensitively, ignoring a trailing ellipsis, and names the choices when a step does not match. A top-level title opens that menu. `disabled` is often stale, so the agent tries a disabled item anyway.

### The phantom cursor

During a session the helper draws its own click-through cursor immediately above the operated window. macOS layers covering windows above the cursor. It is a small window of its own (`CursorWindow.swift`): it may stick out past the edges of the operated window, moves along when that window moves, and stays above its sheets. It hides while the window is not on a visible Space. The window is recognized by its number (`_AXUIElementGetWindow`, private); without that function by its frame, and then the cursor also hides when several windows of the app share that frame. The helper's screenshots exclude the cursor. The helper restores the pointer after a mouse event only while the original app still has focus and the session is valid. A session ends on a stop, on `done`, or two minutes after the last command, unless it waits on the person or the person holds it.

### Pause, take over, stop

The helper cancels queued work and drops its window references when it observes a screen lock or console switch. After returning, read a fresh state of the target app in the same turn before sending input. A new `open` can also supply that state if the app has a window. No interrupted action is replayed. A display waking up does not clear a lock. The distributed lock notifications are advisory and can be missed, especially at startup. The console and login checks alone cannot prove that a Mac is unlocked.

In an AppKit trial on December 18, 2026, the sample app's counter advanced throughout a 14.5 second lock. The helper failed 17 consecutive reads, including after display wake. Live readings returned around unlock. The trial used no screenshots or input.

- The menu bar item holds the title, the step, pause, take over and stop. With several agents it counts them, and its menu has a row for each with the same three, then pause and stop for all. ⌥Space or the menu pauses and resumes; ⌥⎋ or the menu stops. The keys are about every agent at once. Both are registered only during a session and never reach the app in front. A key another app holds is logged, and the menu then shows no shortcut.
- The person takes over one agent with a click, or more than 12 points of mouse movement within half a second, inside the window the agent acts in. In the background, only bringing that app forward or clicking its window takes over. The helper marks its own events so they never count.
- While paused or taken over, every command that reads or operates an app is refused with `paused` or `taken-over`, and a running action is cancelled.
- A take-over ends by itself once the person's mouse and keys rested 5 seconds, unless, behind their work, the operated app is in front. A pause lasts until they resume.
- A stop cancels what runs and ends the session. Later commands get `stopped` until the next `cu state` or a `clear-stop`, which the daemon sends once it told its agents.
- `take-over` on the socket is the button in Ruimte. It holds the session like a click in the window and brings that window to the person, on whatever Space it is. The app is then in front, so the agent gets it back once the person leaves it.
- `pause`, `resume` and `stop` on the socket are the same items, for one `agent` or without it for all. They and `doctor` answer with `sessions`, each with its `agent`, `active`, `mode` and `stopped`, and with `stops`, which counts how often the person stopped all of them.

### The look

`Sources/Phantom` holds the look (`OverlayStyle.swift`, `PhantomForms.swift`, `PhantomLook.swift`, `Motion.swift`), after 8a and 9a of the design. The cursor is graphite with a white rim on every ground, and color appears only in its signs. Every form is an outline of 160 points, so any two morph point by point. The cursor travels on an arc that bows up the screen, and a longer way takes longer (`PhantomTravel`); under Reduce Motion it jumps. With two or more agents at work each cursor wears the name of its chat below it, on the color of the project (`NameLabel`); the words on it are white or nearly black, by the rule of the client's `accent-contrast.ts`. Near an edge of the screen the label turns to the other side. `cu render` draws it offscreen without a grant or screen:

```sh
cu render sheet --theme both --scale all --out /tmp/phantom   # the forms and every state
cu render scroll --direction up --at 0.6 --scale 3            # one state at one moment
cu preview                                                    # a window with every state live, the travel, and the menu bar item
```

The menu bar item (`StatusMenu.swift`) shows a template arrow and the time, or, while the agent waits for the person, a pulsing amber dot and the step with the time. Its menu opens with a head of the cursor on a graphite tile, the title, the step and the time.

## Known limitations

- `cmd+z` on AZERTY or Dvorak presses the US-position key, since keys are ANSI key codes. `type` is unaffected.
- A full state reads the key window, its sheet and open menus. The helper skips screenshots of windows it cannot uniquely identify.
- An app that draws its own controls, such as a game, may ignore a click sent to its window.
- When accessibility loses the window, the missing reading cannot satisfy `wait --gone` and breaks the three equal readings needed for `settled`. A wait for an element value checks that its original window is still available before reading that element.
- The screenshot composes the app's windows in stacking order, so another window of the same app can show behind the key window.
- Autocorrect and smart substitutions in the target app still apply.
- Some apps report an `AXPress` as done without acting. Click on coordinates then.
- Typing never takes over.
- In the background a fully covered Chromium or Electron window may show a stale picture and tree, unless the app runs with `--disable-backgrounding-occluded-windows`.
