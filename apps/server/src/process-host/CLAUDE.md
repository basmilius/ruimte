# Process host

A terminal and the agent CLI of a chat do not run in the daemon but in a process host: the daemon's own binary started as `ruimte process-host <socket>`, in a session of its own. The daemon can be replaced while they run, and the next one takes them over (`SessionManager.takeOver`, `ChatManager.takeOver`).

## Both

- The host knows processes, not sessions or threads. What the next daemon needs (the session id, the hook token, the agent, the launch) is a note the daemon leaves with each process (`sessions/session-note.ts`). It stays in the host's memory and never goes to disk, since it holds a token.
- A host lives across updates, so a daemon talks to hosts of older builds. A message and a note only gain optional fields. `HOST_PROTOCOL` moves only when an older host cannot be spoken to at all; such a host is left alone and ends its processes after ten minutes.
- New work goes to a host of the daemon's own build (`hosts.ts`). An older host is retired and leaves with its last process.
- Only an announced replacement keeps what runs: the self update, or `POST /machine/hand-over` followed by a stop within a minute. Any other stop ends it, so quitting Ruimte or `ruimte service uninstall` leaves nothing behind.
- Under systemd the host starts in a scope of its own, since a unit ends everything in its cgroup. Where that fails `outlives` is false, and an update waits for the work as it did before.
- On Windows everything stays a child of the daemon, because an update cannot replace an executable that runs. The same goes for a home whose path is too long for a socket.

## Terminals

- The host keeps output only until a snapshot holds it (`saved`), at most 4 MB per process, oldest first out. A screen is the snapshot plus what came after its offset, never both (`sessions/parsed-offset.ts`).
- A process is slowed down while it runs more than 256 KB ahead of the daemon's screen, and never while no daemon is there.
- After a crash of the daemon they wait ten minutes for the next one.

## Chats

- The host runs the backend of `@adecore/agents` (`host-chats.ts`) and the daemon a stand-in for it (`hosted-backend.ts`), since the state of a CLI's protocol cannot be picked up halfway from its raw output. The thread stays in the daemon.
- Only the CLIs in `chat-backends.ts` run here. A backend that needs something of the daemon while it works stays in the daemon, or asks for it over `chat.ask`, which waits while no daemon is there.
- An event counts once the daemon that heard it confirmed it or left with its number (`chat.leave`). What came later goes to the next daemon, in order and once.
- A chat is handed over only in a turn or with work in the background, and never while a prompt or a steer waits for the CLI's word that it took it. A chat that cannot go over falls back to a resume.
- What a daemon leaves without a `chat.leave` ends at once, a crash included: only that daemon knew where its thread stood.
- A chat on a host of an older build moves to the current one with its next turn, once nothing runs in it (`outdated`).
