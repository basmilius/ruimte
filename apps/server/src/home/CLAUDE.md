# Home

The page a person opens Ruimte on. The clients draw Ruimte's own column themselves; this folder has the two columns an agent writes, the one Home chat, and the live data the cards read. The wire is `packages/contracts/src/home.ts`, the area `src/handlers/home.ts`, the tools `src/tools/home-tools.ts`.

- `$RUIMTE_HOME/home.json` holds a page per device and the ids of the Home chat (`home-store.ts`). A file that does not read is moved aside as `home-unreadable-<time>.json` at the start, and Home starts empty. While it cannot be moved, every write is refused with `home-unreadable`.
- One counter gives every write its `rev`, over all pages. `home_read` prints it as `revision`, and a tool call that names it is refused with `rev-conflict` once a page it writes has a later one. So one number covers a call for several devices, which writes all of their pages or none.
- A device is what a client says it is in `home.watch`. The id only picks a page and grants nothing. A client may read and write every page, since each is the person's own.
- `home.changed` goes to the connections that watch as a device whose page was written. The others hear it only when the list of devices or the Home chat changes, or a page turns from empty to written and back.
- The Home chat is a hidden chat view in Chats (`home-chat.ts`), made by the first `home.start` and again once its view is gone. It is no inline chat (`inlineChat` in `wiring/agents.ts`): it keeps its folders and tools, no request lists, moves or removes it, and `chat.list` names it after a restart.
- `PromptDevices` knows which device a prompt came from, also after it waited in the queue. It follows a message by its request id, or by the block a choice answers, from the send through the queue into the thread, and never by its words. Where two devices cannot be told apart it says unknown. The agent hears it in a line in front of the prompt (`homePromptNote`), the thread does not show it, and the tools write that page when a call names no device. It is not kept over a restart; the agent then names one.
- The tools have the audience `home`: only the session of the Home chat and of a run of a routine in Chats (`HomeChats.roleOf`) lists them. Every other agent of this machine (a visitor) hears one sentence about Home and gets them on request: `guide` topic `home` says how to write a card, `tool_list` prints the schemas and `tool_run` runs them, so no other session pays for them. No client elsewhere has them in any tier, and neither does an agent another machine started. They run no action, since a person writes no page.
- A card keeps the project of the visitor that wrote it (`writtenFrom`), which never goes on the wire.
- `home.choose` with a `requestId` it saw is answered with the first outcome and sends nothing, also after a restart, since the chat keeps the id with the message. A refused choice sent nothing, so its id may try again.
- A UI block in an answer of the Home chat reads for a connection that said which device it is, since no window holds Chats for that conversation (`Home.converses`). Every other chat still needs its project held.
- A card is stored as the markup its agent wrote and compiled for the wire (`home-cards.ts`). Its `revision` is a digest, so a client that asks for a version that was replaced gets `block-stale`.
- The sources of a card are in `home-sources.ts`, their arguments and rows in `context/ui-source-args.ts`, from which the agent's note is made. A new source is one entry in each. A reading serves everyone who asks within ten seconds, or 30 for the ones that ask a code host, and nothing is read unless a client asks. A request looks once at which projects are open and hands that list to the source and to the key its reading is kept under. So a reading over the projects counts only for exactly the projects it was made from, and a choice is refused with `stale-read` when one of them closed before it goes out.

## Product rules

Decisions the code cannot show. Do not reverse one without asking Bas.

- What a card reads goes to the person's client and never to an agent: no tool prints a reading, and `home_read` prints the markup. So a card may name a project its agent may not reach. A choice is the one way back, since the person sends it. While agents may not reach the other projects, a choice that prints a reading is refused.
- Any agent changes Home when the person asks it to (December 28, 2026). While agents may not reach the other projects, `home_read` gives a visitor only the cards written from its own project; of the others it prints the id and the place, so a page can be written with them kept.
- A card names only a project open on this machine that is not Chats, checked when it is written and at every read.
- Nothing here runs on a clock. A page that is written again every morning is a routine the person approved.
