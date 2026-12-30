# Client state

- State about a machine is keyed on the id it mints, never its address; only `keys.ts` writes `${endpointId}:${nodeId}`.
- A canvas change either makes a step (`remember`) or goes through `withoutStep` (`canvas-history.ts`), which writes its fields into the steps held as well. A change that does neither is lost at the next undo.
- Attention is judged once in `attention.ts`, and `agent-work.ts` defines "working". `attention/shell-activity.ts` tells the shell of the agents in every open project, for the dock badge, the menu bar and the quit question. The shell never judges; it only counts an agent that several windows name once.
- Why an idle chat stands still, on an error or on a limit, is read once in `node-stop.ts`, for the project on screen and every other one. A turn a person stopped is neither. A machine that sends no `failure` keeps the status alone.
- A key for the whole app (machines, settings, theme) is reread when another window writes it (`src/shared-storage.ts`), and a new such key joins the list there. What a window keeps for itself stays per page.
- A loose view (file, diff, commit, database) lives only in the layout, never in `project.json`. The layout owns where it stands and which tab is in front; `files.ts` owns what it shows. The pool never holds one the layout does not place (`pruneLoose`), and every open goes through `showLoose`. The layout loads before the panels.
- Closing cells goes through `cell-close.ts`, which asks each loose tab's own question and stops when a person keeps one; the pure grid operations ask nothing. Loose bodies stay mounted, hidden, behind a project view.
- A table promoted to a project view (`promoteLooseDatabase`) shares `useFiles.unsubmitted` with its loose tab. Only a person's `project.save` shares one, and not while its connection is private (`database/view-sharing.ts`).
