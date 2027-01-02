# Computer use

`apps/computer-use/README.md` has the helper and its commands (⌥Space pauses, ⌥⎋ stops; `cu` is a debugging CLI that does not ship).

- Every action needs the machine's switch on (`computer.setEnabled`), else `computer-use-off` and no helper start. Every request to the helper carries the local secret.
- Every action that reads or operates an app needs a person's yes for that bundle id, in every mode; only `apps` asks nobody. "This time" lasts until the agent's turn ends; "always" goes to `$RUIMTE_HOME/computer-use/grants.json`, which no tool writes. The helper gets the pid the person let in, never the agent's name for it. Only a person lists or revokes grants.
- A call waits for a card `APPROVAL_WAIT_MS` (6 s), with `wait` up to `MAX_HOLD_MS` (40 s), then refuses with `awaiting-approval`. A card stays `CARD_MS` (ten minutes) after the last ask (`approvals.ts`).
- One call answers within `CALL_BUDGET_MS` (45 s): agent CLIs end an MCP tool call after about a minute, whatever `MCP_REQUEST_TIMEOUT_S` allows. A `wait` reads for what its call has left (`waitSliceS`) and, short of its timeout, answers `waiting` with the timeout to call again with, never an error.
- An app that runs shells refuses with `terminal` whatever was granted: a process up to three levels below it with a controlling terminal the app does not share, or a bundle id in `terminal-apps.ts`, remembered in `grants.json`. The Ruimte desktop app is never a terminal.
- Agents work side by side, one at a time per app (`lanes.ts`). An app is an agent's from its first action there after the approval, until its turn ends, its node closes, it exits, or another waits while it did nothing there for `APP_IDLE_MS` (10 s) and the person does not hold it. Others get `busy`, or queue with `wait`. Reading takes nothing. An agent that acts in an app another agent acted in since it read it gets `stale-state`.
- Each agent has a session of its own on both sides (`agent-session.ts`, `Agent.swift`), named by its node in the `agent` field. Only actions with `front` run alone (`FrontGate` in the helper).
- Work stays behind the person's unless `front`; what needs the front refuses with `needs-front` and is never retried in front.
- A pause or take-over makes calls wait within the same budget, then refuse with `paused` or `taken-over`. The helper hands a take-over back once the person rested 5 seconds (`SessionControl.handBackIfQuiet`), so a held call goes on. A cut-off action is never resent. A pause, take-over or stop is about one agent; ⌥Space, ⌥⎋ and a press without a node are about all. A stop tells the agent `stopped` once, drops its this-time grants, and then clears; a stop of all does so for every agent that called since computer use was turned on (`stops` in the helper's replies).
- The daemon rechecks the turn and app grant at the socket write and before returning the result. Only the initial status check can launch a helper for an agent call, and it replaces a running one that knows no `sessions`, left over from an update. A missing helper ends the action.
- A change in the helper's desktop token or availability retires the turn, sequence references and remembered trees. The token stays between daemon and helper. A reported desktop change never authorizes a retry.
- The card in a chat shows the window as live H.264 (`computer.watch`, `films.ts`), once per window and width however many watch, until the last viewer unwatches, hides its window or goes. The helper films only the window an agent has now, and only while somebody looks. The pixels travel as binary `computer.video` frames, what is known of the window as `computer.view`. The picture is never stored or logged, and its stream has no address under `/live-stream`.
- A client or helper without video keeps asking for pictures (`computer.frame`), again after each answer. Equal asks share one answer, and one with `since` gets no bytes while nothing changed.
- The helper photographs up to 30 times a second and never uses `SCStream`: macOS draws a sharing mark over the buttons of every window in a stream, in the picture and on the Mac itself.
- The screen for agents (`computer.setAgentScreen`, off by default) is one display without a panel that the helper makes for all agents and that exists only while a window stands on it. `open` sends an app there only when it starts it; any other window goes only when a person presses for it (`toAgentScreen`). A window goes home at the end of its agent's session, at a take-over and when the switch goes off.
- What the card says about each action the client reads from the stored tool calls (`apps/client/src/computer/actions.ts`). Typed text never shows there.
- The tree an agent last saw lives in the daemon (`tree-diff.ts`) and also goes with the node or when computer use is turned off.

## Product rules

Decisions the code cannot show. Do not reverse one without asking Bas.

- Computer use is the desktop's own door, off per machine until a person turns it on. Then the `computer_*` tools operate any app, Ruimte included, only after a person let the agent into that app (this time or always, in every mode), and never a terminal.
- Letting an agent into Ruimte itself is the person's own risk. It can do there whatever the person can, and the daemon refuses nothing extra from the Ruimte window meanwhile.
- Computer use is a lasting part of Ruimte, also the way agents check their own UI work (2026-11-09).
- The look of the phantom cursor is Bas's design work; a change elsewhere leaves it as it is. The helper has no session bar: its title, step, pause, take over and stop sit only in the menu bar item (2026-11-09).
- Its code shares what it has in common with devices (`person-hold.ts`, codes instead of message prefixes), and the helper names a refusal with a `code` (`home-refused` for a request without this home's secret).
