# Databases

`apps/server/README.md` ("Databases") has the files, the helper and the passwords. The agent tools: `apps/server/src/tools/database-tools.ts`.

- The daemon runs the `@adecore/database` host behind `database.request`, with Ruimte's checks on connections and files; the compiled daemon carries the helper in `native/`. A project's connections live in `.ruimte/databases.json` and its private twin, never with a password.
- The SQL server and SQL in PHP strings read the daemon's schema snapshots (`schema-snapshots.ts`). Which connection a file reads is one person's choice in the private project file (`sql-analysis.ts`).
- `WriteTracker` (`database-writes.ts`) reads what was written off every request to the helper, whoever sent it, and `DatabaseChanges` tells the project's clients (`database.changed`). A write in a transaction counts at its commit. Everything that writes to a database goes through `DatabaseService.handle`, or an open table does not hear of it.
- A write from outside Ruimte (a migration in a terminal, another program) is only seen for a SQLite file in the project, and only by a client with one of its tables open: `fs.watch` says the file moved and SQLite's own `data_version` says whether somebody committed (`apps/client/src/database/sqlite-file.ts`). Nothing polls a server.

## Product rules

Decisions the code cannot show. Do not reverse one without asking Bas.

- Agents read a project's databases through the `database_*` tools, read-only by default: one SELECT or WITH statement through `page` on a read-only session, and a SQLite file only inside the project folder or the agent's own worktree.
- An agent in a worktree opens the copy of a SQLite file in that worktree (Bas, December 27, 2026). Without one it opens the file of the project folder, and every answer names the file and which of the two it is. The file of another worktree stays closed. What a person allowed (off, read, write) counts for the connection, so it holds for both files.
- Writing (`execute`) works only on a connection a person on this machine set to write, kept under `$RUIMTE_HOME/database-access`, never in the project (`agent-access.ts`), and never from `supervised`. A client elsewhere is judged by the ceiling on its credential (`callerMode` in `agent-calls/mode.ts`).
- The daemon holds a password only in memory, handed over by a project client and bound to where the connection pointed then. It drops it when the last client lets the project go (`agent-passwords.ts`).
