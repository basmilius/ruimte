# Client

The rules of the React UI that hold across its folders. `README.md` is the map; the rules of one folder sit in a `CLAUDE.md` beside it (`src/browser`, `src/canvas`, `src/canvas-model`, `src/capture`, `src/dictation`, `src/git`, `src/language`, `src/state`, `src/transport`).

## Conventions

- A feature registers its commands: its rows (title, menu place, palette, shortcut), the `when` facts it adds to the menu and its handler, in a `command-table.ts`, `commands.ts` and `menu-facts.ts` of its own folder, installed from `wiring/commands.ts` or `wiring/workspace-commands.ts`. The menu, the palette and both key listeners only collect them and run one handler per id; `shell/menu/context.ts` holds the facts of the window alone. A generated row (a project, a recent folder) comes from a kind in `commands/generated.ts`. A command that a person's usage report may name is in the allow-list of `packages/pulsar/src/usage-desktop.ts`, which `commands/usage.test.ts` holds against the registry.
- Shortcuts bind on `window`, once per kind: the window's own in `shell/app-shortcuts.ts` and the project's in `shell/workspace-shortcuts.ts`, both thin hooks over `commands/key-dispatch.ts`, and a drawing view's tools in `drawing/use-drawing-keys.ts`. A feature adds a binding to a command row or to the workspace key list of its own folder and never a listener per cell or node. Every shortcut still needs a modifier.
- A panel (`registry/panels.ts`), a settings section (`registry/settings-sections.ts`), a dialog (`registry/dialogs.ts`, with its state from `registry/dialog-state.ts`), a node kind (`registry/node-kinds.ts`), a view kind (`registry/view-kinds.ts`), what an extension renders of a kind (`registry/export-kinds.ts`), the body of a loose tab (`state/tab-bodies.ts`) and a drag a cell takes as a tab (`surface/tab-drags.ts`) are each contributed from the feature's own folder and named once in `wiring/`. `shell/Panel.tsx`, `SettingsDialog.tsx`, `NodeFrame.tsx`, `ViewHost.tsx` and `SplitGrid.tsx` only look them up.
- An agent in a list is one row, whichever project or machine it is in: `sidebar/agent-node.ts` says how it stands and `sidebar/AgentRow.tsx` draws its icon, title and marks. The sidebar, "Needs you" and the attention queue (`overview`) wrap it with what only that list has, such as dragging, folding or renaming. The agents of one chat, at the pill over its composer (`chat/agents`), are a tree with the mark in front and draw their own rows.
- A new surface that draws data of its own gets an `ErrorBoundary` (`@adecore/ui`), keyed so it resets only while it holds an error.
- A zustand selector that builds a new array or object per call loops forever under `useShallow`: select the object and derive in render.
- The client and ADE CORE's React packages build with the React Compiler (`react-compiler.ts`), enforced by `bun lint`.
    - No `useMemo`, `useCallback` or `memo` the compiler covers. Keep one only where an effect depends on the value, for a row of a long list, or in a function the compiler leaves as written.
    - A value read in render from outside React goes through `useSyncExternalStore`.
    - A hook is called by its `use` name, never passed as a value.
    - A language or region change empties every compiled cache (`src/compiler-runtime.ts`).
- Home and the workspace are separate chunks, and so is Home from the first load: nothing `main.tsx` or Home (`shell/HomeFrame.tsx`) imports statically may reach `shell/WorkspaceShell.tsx` or what only it draws. A panel, view or dialog not every workspace opens loads through `lazyNamed` or `lazyDialog` inside its `ErrorBoundary`. A chunk that fails to load reloads the page once (`src/stale-chunks.ts`), unless only a prefetch asked for it.
- The splash screen (`src/splash`) is a script of its own that `splash-page.ts` puts before the app's chunks, on the desktop and Station but not in Bench, so it imports no React, store or token. `timeline.ts` holds its moments and `plays.ts` which starts play it. The word leaves once it is lit, whether a machine answered or not, and waits only for a page to be drawn. That wait has no limit: a page a window can start with, an error screen included, renders `<AppArrived />` or the splash screen stays over it for good. So a page says itself that it is still connecting, never that there is nothing or that a machine is away before a first try failed. The word lands on whatever carries `data-splash-landing`.
- UI uses only semantic tokens (`@adecore/ui/theme.css`, `@adecore/agents-react/theme.css`, `styles.css`), no raw colors.
    - A border is an alpha over what is behind it, and every surface clips its background to the padding box.
    - Tooltips are `Tooltip`, never `title`. Icon buttons are `IconButton`, related ones in a `ButtonGroup`.
    - Icons are Lucide through `Icon`, except `FileIcon`, `ProviderLogo` and `RuimteMark`.
    - No fractional pixels; a `rem` or `em` resolves to whole pixels.
- The interface is in English and Dutch (`src/i18n`, its README has the glossary). English is the source and fallback, and `locales.test.ts` fails when the two drift. Tests read English, so assert a label on the sentence, not the key.
- Every number, date, time and duration a person reads comes from `@adecore/ui/format`, the client's only `Intl` formatter builder (`src/format/source.ts`).
    - Language and region stay apart on purpose: the language writes the words, the region the order, separators and clock.
    - The region follows the language unless set, and `system` comes from the shell (`app.getSystemLocale()` beside `app.getPreferredSystemLanguages()`), since Chromium's locale is the bundle's language.
    - A surface that would sit still through a region change calls `useFormatLocale()`.
