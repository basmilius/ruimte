# Process host

A terminal does not run in the daemon but in a process host: the daemon's own binary started as `ruimte process-host <socket>`, in a session of its own. The daemon can stop, crash or be replaced while it runs, and the next one takes the sessions over (`SessionManager.takeOver`).

- The host knows processes, not sessions. What the next daemon needs (the session id, the hook token, the agent, the launch) is a note the daemon leaves with each process (`sessions/session-note.ts`). It stays in the host's memory and never goes to disk, since it holds a token.
- A host lives across updates, so a daemon talks to hosts of older builds. A message and a note only gain optional fields. `HOST_PROTOCOL` moves only when an older host cannot be spoken to at all; such a host is left alone and ends its processes after ten minutes.
- New terminals go to a host of the daemon's own build. An older host is retired and leaves with its last process.
- The host keeps output only until a snapshot holds it (`saved`), at most 4 MB per process, oldest first out. A screen is the snapshot plus what came after its offset, never both (`sessions/parsed-offset.ts`).
- A process is slowed down while it runs more than 256 KB ahead of the daemon's screen, and never while no daemon is there.
- Only an announced replacement keeps terminals: the self update, or `POST /machine/hand-over` followed by a stop within a minute. Any other stop ends them, so quitting Ruimte or `ruimte service uninstall` leaves nothing behind. After a crash they wait ten minutes for a daemon.
- Under systemd the host starts in a scope of its own, since a unit ends everything in its cgroup. Where that fails `outlives` is false, and an update waits for the terminals as it did before.
- On Windows a terminal stays a child of the daemon, because an update cannot replace an executable that runs. The same goes for a home whose path is too long for a socket.
