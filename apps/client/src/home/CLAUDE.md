# Home

What a window shows outside a project. The first column is Ruimte's own and covers every connected machine; the other two are the page an agent wrote for this device, on one machine (`home-machine.ts`). The wire and the machine's side are in `apps/server/src/home/CLAUDE.md`.

- `columns.ts` says how many of the three columns fit. With all three, the first is the workspace's sidebar (`shell/HomeFrame.tsx`), always 330 pixels wide (`OWN_WIDTH_PX`), and the page of the agent is the sheet. With fewer, `Pager.tsx` holds all of them on the sheet and each scrolls by itself.
- The first column is drawn into one element that moves between those two places (`own-host.ts`), so an answer being typed there survives a window that grows or shrinks.
- The own column is built from the same rows as the sidebar and the attention queue (`own-rows.ts`), so a rule about what works, waits or failed lives there and not here.
- Only the watch of the Home on screen writes a machine's page to the state (`pages.ts`). Taking over a page, forgetting a device and starting the chat write nothing, since the machine tells every watching client before it answers.
- `ui-block/` draws a card's block and knows only its port (`port.ts`), nothing of Home. It stands in for the block runtime `@adecore/agents-react` does not export. Its table is Home's own (`HomeTable.tsx`), and a block says when it was read only while a reading fails or is on its way.
- An agent lays a page out and then fills it card by card, so `use-arrivals.ts` says what each change brought: a new card opens its own room, a `pending` one holds a placeholder until it is filled, and one written again lights up along its edge. A light runs along the top while the Home chat works.
- Output and Routines in the rail are those of the machine that keeps Home (`HomeMachineScope.tsx`), over all its projects. What a person opens from there opens in its own project (`output/open-in-project.ts`). Output stands beside the page while the number of columns stays the same, and over it otherwise.
- The Home chat is made as soon as Home is on screen (`prepareHomeChat`), so its composer has everything from the start. `FirstQuestion.tsx` stands in until that chat is read, and where it could not be made.
- The Home chat runs outside a project window, so its host brings the machine and project a chat otherwise takes from the workspace (`HomeChatHost.tsx`).

## Product rules

Decisions the code cannot show. Do not reverse one without asking Bas.

- Always three columns in the same order: Ruimte's, then the two of the agent. Where they do not fit, a person pages sideways, one column per step.
- The own column has no cards except in Needs you, a stack that is answered in place and never folds. Every other section folds.
- Only a root agent has a row, with the icon of its project, its own icon and its name, and no project name. A sub-agent that waits shows at the view it belongs to.
- Only agents change the page. A person folds a card, or takes over the page of another device, and does nothing else to it: no moving, resizing, adding, removing or pinning.
- Every device has a page of its own. The one lasting Home chat serves them all and stays hidden; the whole conversation opens apart from Home.
