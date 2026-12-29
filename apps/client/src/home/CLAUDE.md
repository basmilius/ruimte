# Home

What a window shows outside a project. The first column is Ruimte's own and covers every connected machine; the other two are the page an agent wrote for this device, on one machine (`home-machine.ts`). The wire and the machine's side are in `apps/server/src/home/CLAUDE.md`.

- `columns.ts` says how many of the three columns fit. With all three, the first is the workspace's sidebar (`shell/HomeFrame.tsx`), always 330 pixels wide (`OWN_WIDTH_PX`), and the page of the agent is the sheet, its two columns together at most 1200 pixels wide. With fewer, `Pager.tsx` holds all of them on the sheet and each scrolls by itself.
- The first column is drawn into one element that moves between those two places (`own-host.ts`), so an answer being typed there survives a window that grows or shrinks.
- The own column is built from the same rows as the sidebar and the attention queue (`own-rows.ts`), so a rule about what works, waits or failed lives there and not here. Finished is the exception: it holds the ten agents that stopped last, read or not, by the end of the turn the machine keeps (`useFinishedAt`), as on the iPhone.
- Only the watch of the Home on screen writes a machine's page to the state (`pages.ts`). Taking over a page, forgetting a device and starting the chat write nothing, since the machine tells every watching client before it answers.
- `ui-block/` draws a card's block and knows only its port (`port.ts`), nothing of Home. It stands in for the block runtime `@adecore/agents-react` does not export. Its table is Home's own (`HomeTable.tsx`), and a block says when it was read only while a reading fails or is on its way.
- An agent lays a page out and then fills it card by card, so `use-arrivals.ts` says what each change brought: cards follow each other in, row by row, on the first page a person sees as well; a new or moved card opens its own room, a `pending` one holds a placeholder until it is filled, and one written again lights up along its edge. A light runs along the top while the chat of the last question works.
- Output and Routines in the rail are those of the machine that keeps Home (`HomeMachineScope.tsx`), over all its projects. What a person opens from there opens in its own project (`output/open-in-project.ts`). Output stands beside the page while the number of columns stays the same, and over it otherwise.
- Two chats stand at the prompt box: that of the last question, whose answer is over the box, and an empty one for the next, whose composer the box shows (`useBoxed` in `Dock.tsx`). A question takes the empty one, so another is prepared at once (`prepareHomeChat`), and the box keeps the composer it has until that one was read. While the answer is open or the last chat asks the person something, the box shows the composer of the last chat instead. `FirstQuestion.tsx` stands in while there is no chat at all.
- `answer.ts` says how the last question shows over the box (`AnswerPanel.tsx`): a line while it works, the whole answer with its blocks once words come, a line again when folded, and a short line instead of an answer when the agent only changed the page. An answer opens by itself only when its question ran while Home was on screen (`answer-standing.ts`).
- The prompt box shows only its input until it has the focus or holds something to act on (`collapsible` of ADE CORE). Opening Home leaves the focus alone, and the composer of a next chat takes it only when the box had it (`FocusKeeper` in `Dock.tsx`).
- A chat of Home runs outside a project window, so its host brings the machine and project a chat otherwise takes from the workspace (`HomeChatHost.tsx`).

## Product rules

Decisions the code cannot show. Do not reverse one without asking Bas.

- Always three columns in the same order: Ruimte's, then the two of the agent. Where they do not fit, a person pages sideways, one column per step. On an iPad the first column is the sidebar, and only the two of the agent share the page.
- The own column has no cards except in Needs you, a stack that is answered in place and never folds. Every other section folds.
- Only a root agent has a row, with the icon of its project, its own icon and its name, and no project name. A sub-agent that waits shows at the view it belongs to.
- Only agents change the page. A person folds a card, or takes over the page of another device, and does nothing else to it: no moving, resizing, adding, removing or pinning.
- Every device has a page of its own. A question is a chat of its own that stays hidden, unless it follows up on an answer that is open, and only the last chat can be read, apart from Home (December 29, 2026).
- An answer stays until the person closes it or asks something new. It never goes by itself (December 29, 2026).
