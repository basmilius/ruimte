# Provenance

`apps/server/README.md` has the format and the requests.

- It lives under `$RUIMTE_HOME/provenance`, written only by the daemon. A client reads it and sets a review state; no tool reaches it.
- It is an observer (`ChatCore.observe`) and only notes: nothing waits on it, nothing acts on it, a failure is logged and forgotten, and no handler starts work beyond its own file.
- A write is found again on disk, never trusted from the tool call, which only says which hunks are the agent's (`WriteSignature`). Diff against the turn's checkpoint tree first, the file's record second.
- A run from the checkpoint alone is `via: 'checkpoint'`, a guess. When HEAD moved in a turn, a touched file gets such a run only if it differs from the new HEAD, and an unreadable move claims nothing. A run noted over a checkpoint that already differed from the turn's starting HEAD is not dropped against HEAD at note time.
- Provenance ends where git blame begins: a line HEAD holds unchanged is dropped, whoever wrote it. Never keep a run to show it next to a commit.
- A run is a place, mapped through every change by line hashes, one id across its pieces. Replaced lines lose their run.
- Only files inside the project folder count, and every request is held to that folder and `MachineHome`. A written path is compared on its real path and kept under the folder as the project was opened, since a CLI may report the real path of a project opened through a symlink. A write through a symlink in the project belongs to the file it leads to, and to nothing when that is outside. A worktree chat's files are not the project's.
- Bounds: runs past 30 days, gone files and forgotten projects (`forget`) are dropped; 300 records per project, 500 runs per file; `before` up to 200 lines or 16 KB, left out above that, never cut.
- Nothing here changes a file or schedules work on a clock.

## Which chat a commit came from

By Bas's choice the machine keeps a register from commit to chat and turn (December 27, 2026): `commit-register.ts`, one file per repository under `$RUIMTE_HOME/commit-chats`. The rule above stands beside it. The register holds hashes, chats and turns and never a line of code, and no commit gets a trailer or other attribution.

- Three things write it (`commit-origins.ts`): a commit of the git panel, from the provenance of the staged files, read before the commit ends it; a worktree merge, from the `nodeId` in the worktree register; and a turn in which HEAD moved.
- A commit of the panel and a merge wait for their note, so it is there before the worktree goes. A failure is logged and holds up neither.
- A turn is certain of a commit only when the CLI reported a write to every file in it before it was made. Any other commit made in that checkout during the turn is possible, and more than one chat can be. What a pull, a fast-forward or a switch brought in is no turn's: the checkout's own reflog tells.
- A certain chat takes the place of possible ones. A turn never adds to what the panel or a merge noted.
- A rebase and an amend carry what was known to the new hash.
- Bounds: 2000 commits per repository, the oldest noted first to go. The file of a repository that is gone is cleared 30 days after its last note, since a disk that is not attached looks the same.
- A node that is no chat, a terminal for one, is never named.
