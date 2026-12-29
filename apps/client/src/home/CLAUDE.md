# Home

What a window shows outside a project. The first column is Ruimte's own and covers every connected machine; the other two are the page an agent wrote for this device, on one machine (`home-machine.ts`). The wire and the machine's side are in `apps/server/src/home/CLAUDE.md`.

- `columns.ts` says how many of the three columns fit. With all three, the first is the workspace's sidebar (`shell/HomeFrame.tsx`), as wide as the one of a project, and the page of the agent is the sheet. With fewer, `Pager.tsx` holds all of them on the sheet and each scrolls by itself.
- The first column is drawn into one element that moves between those two places (`own-host.ts`), so an answer being typed there survives a window that grows or shrinks.
- The own column is built from the same rows as the sidebar and the attention queue (`own-rows.ts`), so a rule about what works, waits or failed lives there and not here.
- Only the watch of the Home on screen writes a machine's page to the state (`pages.ts`). Taking over a page, forgetting a device and starting the chat write nothing, since the machine tells every watching client before it answers.
- `ui-block/` draws a card's block and knows only its port (`port.ts`), nothing of Home. It stands in for the block runtime `@adecore/agents-react` does not export.
- The Home chat runs outside a project window, so its host brings the machine and project a chat otherwise takes from the workspace (`HomeChatHost.tsx`).

## Product rules

Decisions the code cannot show. Do not reverse one without asking Bas.

- Always three columns in the same order: Ruimte's, then the two of the agent. Where they do not fit, a person pages sideways, one column per step.
- The own column has no cards except in Needs you, a stack that is answered in place and never folds. Every other section folds.
- Only a root agent has a row, with the icon of its project, its own icon and its name, and no project name. A sub-agent that waits shows at the view it belongs to.
- Only agents change the page. A person folds a card, or takes over the page of another device, and does nothing else to it: no moving, resizing, adding, removing or pinning.
- Every device has a page of its own. The one lasting Home chat serves them all and stays hidden; the whole conversation opens apart from Home.
