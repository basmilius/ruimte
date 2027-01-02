import './css';
import type { ComponentType, ReactElement } from 'react';
import type {
    AgentRunOptions,
    ArtifactRef,
    ArtifactVersionRef,
    Json,
    KeyStore,
    NodeInfo,
    NodeRef,
    ProjectAgent,
    ProjectAgents,
    ProjectApi,
    ProjectArtifacts,
    ProjectBrowser,
    ProjectCanvas,
    ProjectChats,
    ProjectContext,
    ProjectDatabase,
    ProjectDevices,
    ProjectDiagrams,
    ProjectDrawings,
    ProjectEvents,
    ProjectFiles,
    ProjectGit,
    ProjectInfo,
    ProjectLanguage,
    ProjectLaunches,
    ProjectPlans,
    ProjectProcesses,
    ProjectProviders,
    ProjectRef,
    ProjectRoutines,
    ProjectTerminals,
    ProjectUsage,
    ProjectViews,
    ProjectWorktrees,
    Result,
    SettingValue,
    Text,
    TextPosition,
    TextRef,
    ViewInfo,
    ViewRef
} from './project';

export * from './project';

/** What a method of `server/` answers once it crossed as JSON: `undefined`, and so a method that returns nothing, arrives as `null`. */
export type Returned<Value> = Value extends undefined | void ? null : Value;

/** A component is always handed over as a lazy import: `() => import('./Panel')`. */
export type LazyComponent<Props = {}> = () => Promise<{ default: ComponentType<Props> }>;
/**
 * What draws a surface. A `frame` is an HTML file of the pack, sandboxed on its own. It calls a method of `server/` with
 * `parent.postMessage({ ruimte: 1, id, method, args }, '*')` and gets `{ ruimte: 1, id, ...Result }` as a message, so several calls
 * run side by side, each told by the `id` the frame gave it.
 */
export type Surface<Props = {}> = { component: LazyComponent<Props> } | { frame: string };

export interface PanelHandle<Params = void> {
    /** One panel shows at a time, so it takes the place of the one a person has open. */
    open(params: Params): void;
    /** Closes this panel. Another one a person has open stays. */
    close(): void;
    setBadge(text: string | null): void;
    setTitle(title: Text): void;
}

/** `icon` names a Lucide icon. Without one, a surface shows the extension's `assets/icon.svg`. */
export function definePanel<Params = void>(
    panel: { id: string; title: Text; icon?: string; minWidth?: number } & Surface<{ params: Params | undefined }>
): PanelHandle<Params>;
export function defineSidebarCard(card: { id: string; title: Text; component: LazyComponent }): void;
/** `params` is kept with the view in the project, so it is JSON. A view opened without them, as `New <title>` opens it, gets undefined. */
export function defineView<Params = Json>(
    view: { id: string; title: Text; icon?: string } & Surface<{ params: Params | undefined }>
): {
    open(params?: Params): void;
};
/** The component gets its own node as `node`, to hand to `useNode`, `canvas.update` or any call that takes one. */
export function defineNode<Data = Json>(
    node: {
        id: string;
        title: Text;
        icon?: string;
        size?: { width: number; height: number };
        /** What a new node holds, `{}` without it. A function makes it for each new node, such as one with an id or a date in it. */
        initialData?: Data | (() => Data);
        dataVersion?: number;
        /** `stored` is what an older `dataVersion` kept, which only the extension knows the shape of. */
        migrate?: (stored: Json, fromVersion: number) => Data;
        /** Where "Add" shows. By default the Extensions submenu of the canvas menu, at the spot clicked, and the command palette. */
        addFrom?: Partial<Slots>;
    } & Surface<{ node: NodeRef }>
): void;
/**
 * Over the whole canvas, under Ruimte's own controls such as the minimap in the bottom right. It lets clicks through; set
 * `pointer-events: auto` on what takes them. With `space: 'canvas'` it draws in the canvas's own coordinates instead, over
 * every node, panned and zoomed with them, so a node's `bounds` are where it stands. None of them draws while a node is maximized.
 * Proposed, `canvasFloors`: on screen, Ruimte marks what stands at the bottom of the canvas with `data-canvas-floor`,
 * `ledge` where something may stand on top, such as the dock, and `wall` where it may only walk up to, such as the
 * minimap and a prompt card. Find them from your own element with `closest('[data-canvas-overlay]')`; one that fades
 * away says so in its opacity. These marks may change in any release, so name `canvasFloors` under `proposed` in the
 * manifest before you read them.
 *
 * With `space: 'node'` it draws once for every node a collapsed group does not hide, in the canvas's own coordinates, at
 * that node's height in the stack: over the node and under every node in front of it. `node` names the node it is drawn
 * for, and it unmounts when that node goes or a group hides it.
 */
export function defineCanvasOverlay(
    overlay: { id: string; component: LazyComponent; space?: 'screen' | 'canvas' } | { id: string; component: LazyComponent<{ node: NodeRef }>; space: 'node' }
): void;
/**
 * Opens every file with these extensions, without the dot, such as `md`, in your component, with Ruimte's own view one
 * click away. `text` is null for a file that is no text, and for one outside the project folder or in `.git` or
 * `.ruimte`, wherever its path leads.
 */
export function defineFileViewer(viewer: {
    id: string;
    title: Text;
    extensions: string[];
    component: LazyComponent<{ file: FileInfo & { text: string | null } }>;
}): void;
/** Draws a fenced block of this language in a chat and in markdown, on this client. Elsewhere it stays code. */
export function defineMarkdownBlock(block: { language: string; component: LazyComponent<{ source: string }> }): void;
/**
 * Your own UI over the app: Ruimte draws the header with `title` and a close button, and animates it; you draw the body. `open`
 * answers what `close` was given, or null when a person dismissed it.
 */
export function defineOverlay<Params = void, Answer = void>(overlay: {
    id: string;
    title: Text;
    size?: 'sm';
    component: LazyComponent<{ params: Params; close(answer?: Answer): void }>;
}): { open(params: Params): Promise<Answer | null>; close(): void };
/** A call of a tool in a chat, as the thread holds it. */
export interface ToolCall {
    name: string;
    input: Json;
    output: string | null;
    state: string;
}

/** Draws these tools' calls in a chat, by their exact name, instead of the thread's own view. */
export function defineToolResult(result: { id: string; tools: string[]; component: LazyComponent<{ call: ToolCall }> }): void;
/** Rows in the command palette for what a person types. It waits for a pause in the typing; a slow or failing one costs only its own rows. */
export function definePaletteSource(source: {
    id: string;
    title: Text;
    search(query: string, context: BaseContext): Promise<{ id: string; title: Text; detail?: Text; run(): void | Promise<void> }[]>;
}): void;
/** Opens a changed file with these extensions, without the dot, such as `md`, in your component, with Ruimte's own diff one click away. */
export function defineDiffViewer(viewer: { id: string; title: Text; extensions: string[]; component: LazyComponent<{ file: FileInfo; diff: string }> }): void;
/**
 * Needs `languages.provide`, and the id under `provides.languages` in the manifest. A language of your own: the files it covers and
 * the TextMate grammar the editor and the viewer color them with, so a language pack is more than a language server. `id` is what a language server of yours names under `languages`, in
 * lowercase letters, digits and dashes. `extensions` are without the dot and `filenames` are whole names, such as
 * `Lintelfile`. `grammar` is the path of a JSON file in your pack, at most 512 KB, read when the first such file opens.
 * A language Ruimte knows itself keeps its own grammar, and of two extensions with one id the first colors the files. A
 * grammar that cannot be read leaves a file without colors, with the reason in the log.
 */
export function defineLanguage(language: { id: string; name: string; extensions: string[]; filenames?: string[]; grammar: string }): void;
/** A mark in the margin of the editor, on one line or on every line up to `endLine`. Lines count from 1. */
export interface EditorDecoration {
    line: number;
    endLine?: number;
    /** What the mark says, which Ruimte draws in a color of its own. */
    kind: 'info' | 'success' | 'warning' | 'error' | 'muted';
}

/**
 * Needs `editorDecorations.provide`, and the id under `provides.editorDecorations` in the manifest. Marks in the margin of the
 * editor, such as coverage or what a linter found. Ruimte asks `provide` for a file when it opens in an editor, and again for
 * every open file after `refresh()`. You are told which file, never its text, and change nothing in it; `useEditorSelection`
 * tells what is selected. At most 2000 marks per file. A mark on a line the file does not have or of a kind Ruimte does not
 * know is left out, and a `provide` that throws leaves the file without your marks, with the reason in the log.
 */
export function defineEditorDecoration(decoration: {
    id: string;
    provide(file: FileInfo, context: BaseContext): EditorDecoration[] | Promise<EditorDecoration[]>;
}): {
    /** The marks changed: Ruimte asks `provide` again for every file that is open in an editor. */
    refresh(): void;
};
/** An icon from your pack, by its path, for files with these extensions, without the dot, such as `md`. */
export function defineFileIcon(icon: { extensions: string[]; path: string }): void;
/** What a person can ask for by voice. It answers in words Voice speaks. Type `Input` after `parameters`, a JSON Schema. */
export function defineVoiceAction<Input extends object = { [key: string]: Json | undefined }>(action: {
    id: string;
    description: string;
    parameters?: object;
    run(input: Input, context: BaseContext): string | Promise<string>;
}): void;
/** New from a template, under Extensions in the canvas menu. */
export function defineTemplate(template: {
    id: string;
    title: Text;
    icon?: string;
    create(context: BaseContext & { at: { x: number; y: number } }): void | Promise<void>;
}): void;
/** A row in the command palette that needs no place in a menu and no shortcut. `defineAction` gives those. */
export function defineCommand(command: { id: string; title: Text; run(context: BaseContext): void | Promise<void> }): void;

/**
 * One field Ruimte draws, by its `key`. A `number` stays between `min` and `max` and moves by `step`. A `time` is a time of day a
 * person picks, kept as `HH:MM` in 24 hours whatever their clock shows, such as `17:30`.
 */
export type SettingField = { key: string; label: Text; description?: Text } & (
    | { type: 'boolean'; default: boolean }
    | { type: 'text' | 'time'; default: string }
    | { type: 'select'; default: string; options: { value: string; label: Text }[] }
    | { type: 'number'; default: number; min?: number; max?: number; step?: number }
);

/**
 * A field of the extension's own settings, with where its value is kept: on this computer, by default, or with `machine` on the
 * machine that runs `server/`, whose `settings` reads and follows it. Each machine then has its own.
 */
export type ExtensionSettingField = SettingField & { scope?: 'computer' | 'machine' };

/** A section of an extension's settings page: a title over a card of fields, like Ruimte's own settings. */
export interface SettingGroup<Field extends SettingField = SettingField> {
    title?: Text;
    description?: Text;
    fields: Field[];
}

/**
 * Settings of your own component as a section of the settings navigation, beside Ruimte's own, instead of a page under
 * Settings, Extensions. Ruimte gives a section only to the extensions it ships itself; any other extension's page stays
 * under Extensions, and `ruimte extension dev` says so once. A row of `search` leads to the `SettingsRow` of your page
 * with that `searchId`.
 */
export interface SettingsSection {
    /** The group of the navigation it stands in. */
    group: 'workspace' | 'ai';
    /** The id of the section of Ruimte it follows, such as `views`; at the end of its group without one, or when Ruimte has none of that id. */
    after?: string;
    /** A Lucide icon; your `assets/icon.svg` without one. */
    icon?: string;
    label: Text;
    description: Text;
    search?: { id: string; label: Text; description: Text }[];
}

/**
 * A tab of your page under Settings, Extensions, as Ruimte's own pages have them: `fields` (one card) or `groups` (a card per
 * group) that Ruimte draws, or your own `component`.
 */
export type SettingsTab = { id: string; label: Text } & (
    | { fields: ExtensionSettingField[] }
    | { groups: SettingGroup<ExtensionSettingField>[] }
    | { component: LazyComponent }
);

/**
 * Your own component, or `fields` (one card) or `groups` (a card per group) that Ruimte draws, or `tabs` of either, at most
 * eight with ids of their own. One call takes one of the four: with `fields`, `groups` or `tabs` beside it, `component` is
 * left out. Read a field with `useSetting`; keys are unique across groups and tabs.
 */
export function defineExtensionSettings(
    settings:
        | { component: LazyComponent; keywords?: string[]; section?: SettingsSection }
        | { fields: ExtensionSettingField[] }
        | { groups: SettingGroup<ExtensionSettingField>[] }
        | { tabs: SettingsTab[] }
): void;
/** A field of `defineExtensionSettings`, or its default while a person never chose and until the machine said what it keeps. */
export function useSetting<Value extends SettingValue>(key: string): Value;

/** A section of a project's settings: `fields` (one card) or `groups` (a card per group) that Ruimte draws. */
export type ProjectSettingsSection = {
    /** What the manifest lists the section under in `provides.projectSettings`. */
    id: string;
    /** The name of the section; the name of the extension without one. */
    title?: Text;
    description?: Text;
    /** A Lucide icon; your `assets/icon.svg` without one. */
    icon?: string;
} & ({ fields: SettingField[] } | { groups: SettingGroup[] });

/**
 * A section in the settings of a project, for a choice that belongs to one project, such as the service its shells open
 * in. What a person chooses is kept on the machine per project, never in the project file, so every computer that opens
 * the project reads the same. Read a field with `useProjectSetting`, and from `server/` with `projectSettings.get`; the
 * keys of all your sections are one set. Needs `projectSettings.provide`, and the id under `provides.projectSettings` in
 * the manifest.
 */
export function defineProjectSettings(section: ProjectSettingsSection): void;
/** A field of `defineProjectSettings` for the project in front, or its default while a person never chose. */
export function useProjectSetting<Value extends SettingValue>(key: string): Value;
export function useMachine(): { id: string };
/** The side drawn here: the window's, or inside a `ThemeScope`, and so in a render, the side of that. */
export function useTheme(): { side: 'light' | 'dark' };
/** Needs `chats.read`. The chat on the machine in front, or null when it has none. */
export function useChat(chat: NodeRef): ChatSummary | null;
/**
 * Needs `agents.start`, since it opens the chat again when it is not running. A chat of the project in front as Ruimte draws it,
 * its thread and its composer, by the ref `agents.start` answered without a `folder`.
 */
export function Chat(props: { chat: NodeRef }): ReactElement;
/**
 * Needs `files.read`. A file of the project drawn as Ruimte shows it in a document, the same as `host.render` draws a
 * `{ file }`: markdown with its frontmatter, pictures and diagrams, code as a code block, or a picture; an HTML file or
 * one that is no text says it cannot be drawn. It reads the file and its pictures as they are saved, inside the project
 * and with this extension's own permission, wherever it stands: in a surface of the extension, where a picture outside
 * the project or on the web is a placeholder that names it by its alt text, or in a component it hands `host.render` or
 * `host.print`, which wait until it and every picture and diagram in it are drawn and answer what it fails with, such as
 * `outside-project` for such a picture. Without `files.read` it throws in a surface, and a render or print with it
 * answers `permission-denied`. Wrap it in `ThemeScope` of `@ruimte/extension/ui` to draw it in one side of the theme.
 */
export function FileDocument(props: { path: string }): ReactElement;
/**
 * Markdown out of a string, drawn as a message in a chat, its code, tables and diagrams too. HTML in it is shown as text. A link to the web opens outside Ruimte, and one to a file of the project opens that file.
 * It shows pictures of the project, which takes `files.read`; one on the web, outside the project or without that permission
 * is a placeholder that names it by its alt text. For a file, use `FileDocument`.
 */
export function Markdown(props: { text: string }): ReactElement;

export interface FileInfo {
    /** Relative to the project folder, with `/`, as `files` and `git` take and answer it. Null for a file outside that folder, which a person opens too. */
    path: string | null;
    /** Where it lies on the machine, written as that machine writes paths. */
    absolutePath: string;
    name: string;
    /** Without the dot. */
    extension: string;
}

/** What every slot, action, widget and other callback is told of the moment it is called in. */
export interface BaseContext {
    /** With an empty `id` and `name` on the start screen, where no project is open. */
    project: ProjectInfo;
    view: ViewInfo | null;
    machine: { id: string };
    theme: 'light' | 'dark';
}

/** `false` hides it, `true` shows it, an object also changes what it shows there. A text under `disabled` says why it is off. */
export type SlotAnswer = boolean | { title?: Text; icon?: string; disabled?: boolean | Text; badge?: Text; order?: number };
export type Slot<Context> = true | ((context: BaseContext & Context) => SlotAnswer);

/** What each place tells. */
export interface SlotContexts {
    selectionBar: { nodes: NodeInfo[] };
    nodeHeader: { node: NodeInfo };
    /** `nodes` is the selection if the node is in it. */
    nodeMenu: { node: NodeInfo; nodes: NodeInfo[] };
    canvasMenu: { at: { x: number; y: number } };
    lineMenu: { from: NodeInfo; to: NodeInfo };
    viewToolbar: {};
    viewMenu: { target: ViewRef & { kind: string } };
    /**
     * The export menu in the dock of an open drawing or diagram, below Copy and Save as PNG and SVG. `target` is that view
     * as a whole, also while a part of the drawing is selected, so say in the title what is exported. Nothing shows there
     * while the view is empty.
     */
    exportMenu: { target: ViewRef & { kind: 'drawing' | 'diagram' } };
    /** `panel` is `extension:<id of the extension>/<id of the panel>`, such as `extension:acme.standup/week`; a panel of Ruimte has a plain name. */
    panelHeader: { panel: string };
    commandPalette: { nodes: NodeInfo[] };
    projectMenu: {};
    sidebarFooter: {};
    editorStatusBar: { file: FileInfo };
    sidebarRow: { node: NodeInfo };
    tabMenu: { target: ViewRef };
    emptyCanvas: {};
    startScreen: {};
    projectBanner: {};
    threadHeader: { chat: NodeRef; node: NodeInfo };
    emptyThread: { chat: NodeRef };
    toolActions: { chat: NodeRef; tool: ToolCall };
    fileRowBadge: { file: FileInfo };
    fileBreadcrumb: { file: FileInfo };
    terminalMenu: { node: NodeInfo };
    browserMenu: {};
    textMenu: { text: TextRef };
    noteToolbar: { node: NodeInfo };
    routineMenu: { routine: RoutineRef };
    composer: { chat: NodeRef; node: NodeInfo };
    messageActions: { chat: NodeRef; message: { id: string; kind: 'user' | 'assistant'; text: string } };
    fileMenu: { file: FileInfo; files: FileInfo[] };
    /** `selection` is what is selected in this file, as `useEditorSelection` reads it, and is only there with `editor.read`. */
    editorToolbar: { file: FileInfo; selection?: EditorSelection | null };
    editorMenu: { file: FileInfo; files: FileInfo[]; selection?: EditorSelection | null };
    /** What the calls of `git` take as `repository`, `.` for the project's own. Null while the panel shows a worktree outside the project folder. */
    diffToolbar: { repository: string | null };
    terminalToolbar: { node: NodeInfo };
    browserToolbar: { node: NodeInfo; url: string };
    /**
     * Beside a chat or a terminal open as a view of its own: over the top edge of a chat's composer, in a terminal's bar. A
     * widget here draws as it is, with nothing around it. `composer` is where the composer's card lies in the widget's box,
     * in whole pixels: its top edge, its right edge from the right of the box, and its width. Null for a terminal, or while
     * the card is not there. Proposed: name `viewAccessory` under `proposed` in the manifest, since these measures may
     * change in any release; a surface in this slot throws without it.
     */
    viewAccessory: { target: ViewRef & { kind: 'chat' | 'terminal' }; composer: { top: number; right: number; width: number } | null };
}

export type SlotName = keyof SlotContexts;
export type Slots<Place extends SlotName = SlotName> = { [Key in Place]: Slot<SlotContexts[Key]> };
export type ContextOf<Place extends SlotName> = { [Key in Place]: BaseContext & SlotContexts[Key] }[Place];

/** Runs the action from code, with what its `run` reads beside the context of the window in front. */
export interface ActionHandle<Context extends object = object> {
    run(context?: Partial<BaseContext> & Partial<Context>): Promise<void>;
    useRunning(): boolean;
}

/**
 * While `run` is pending, its nodes show a spinner that also stops it through `signal`, and a throw reaches the person.
 * Without `slots` it only shows where a menu puts it, and gets that menu's context. Type it with `defineAction<Context>`.
 */
export function defineAction<Place extends SlotName>(action: {
    id: string;
    title: Text;
    icon?: string;
    /** Like mod+shift+k. Needs mod or alt. It gets the context of the command palette. */
    shortcut?: string;
    slots: Slots<Place>;
    run(context: ContextOf<Place> & { slot: Place; signal: AbortSignal }): void | Promise<void>;
}): ActionHandle<SlotContexts[Place]>;
export function defineAction<Context extends object = {}>(action: {
    id: string;
    title: Text;
    icon?: string;
    shortcut?: string;
    run(context: BaseContext & Context & { slot: string; signal: AbortSignal }): void | Promise<void>;
}): ActionHandle<Context>;

export type MenuItem = ActionHandle | 'separator' | { title: Text; run(): void; checked?: boolean } | { title: Text; items: MenuItem[] };

/** A menu of your own: a submenu in a menu, a dropdown in a bar. */
export function defineMenu<Place extends SlotName>(menu: {
    id: string;
    title: Text;
    icon?: string;
    slots: Slots<Place>;
    items: MenuItem[] | ((context: ContextOf<Place>) => MenuItem[]);
}): void;

/** Your own React in a slot. */
export function defineWidget<Place extends SlotName>(widget: {
    id: string;
    slots: Slots<Place>;
    component: LazyComponent<{ context: ContextOf<Place> }>;
}): void;

/**
 * Each method calls `server/` on the machine in front and answers a Result: the code and the words of an {@link ExtensionError} it
 * threw, `failed` with the message of any other throw, `not-found` for a method it lacks, `unavailable` while it cannot run.
 * A method has 50 seconds, past which the call answers `timeout` and the method runs on: for longer work answer at once and say how
 * it ends with `emit`.
 *
 * `.use()` suspends until the first answer for its arguments, which shows the loading state of the surface, and keeps that
 * answer. It asks again after `.reload()` with the same arguments, an event of `reloadOn`, or the connection to the machine coming
 * back, and when a component reads what no component had on screen for more than a second, such as a panel that opens again.
 * Until the new answer is there the last one stays on screen, a failure too, so nothing a person types in goes away. Of the answers
 * no component reads, the last 50 are kept.
 * `.reload()` settles once the new answer is in. The value crosses as JSON, see {@link Returned}.
 */
export type ServerClient<Server> = {
    [Method in keyof Server]: Server[Method] extends (...args: infer Args) => Promise<infer Value>
        ? ((...args: Args) => Promise<Result<Returned<Value>>>) & { use(...args: Args): Result<Returned<Value>>; reload(...args: Args): Promise<void> }
        : never;
};

/**
 * `Events` is the type `server/` hands `emit`, such as `{ 'issues.changed': { open: number } | undefined }`. With
 * `reloadOn`, one of those events has every answer `.use()` kept asked again, once a surface reads it.
 */
export function useServer<Server, Events extends object = Record<string, Json | undefined>>(options?: {
    reloadOn?: readonly (keyof Events & string)[];
}): ServerClient<Server>;

/** Each method of `server/` as {@link ServerClient} calls it, without `.use()` and `.reload()`, which only a component has. */
export type ServerCalls<Server> = {
    [Method in keyof Server]: Server[Method] extends (...args: infer Args) => Promise<infer Value>
        ? (...args: Args) => Promise<Result<Returned<Value>>>
        : never;
};

/** `server/` outside a component, such as in the `run` of a command or an action. Each call goes to the machine in front when it is made. */
export function getServer<Server>(): ServerCalls<Server>;
/**
 * Hears what `emit` says in `server/` on the machine in front, with the payload it was given, while the component is drawn.
 * {@link serverEvents} types the name and the payload.
 */
export function useServerEvent<Payload = Json | undefined>(name: string, listener: (payload: Payload) => void): void;

/** What the client hears of `server/`, typed by the events `server/` says through `serverEvents<Events>().emit`. */
export interface ServerEventHooks<Events extends object> {
    /** As {@link useServerEvent}, with the payload of `name`. */
    useEvent<Name extends keyof Events & string>(name: Name, listener: (payload: Events[Name]) => void): void;
    /** As {@link onServerEvent}, outside a component, with the payload of `name`. Answers how to stop. */
    on<Name extends keyof Events & string>(name: Name, listener: (payload: Events[Name]) => void): () => void;
}

/**
 * The events of `server/` with their types, made once beside the code that hears them, from the same type `server/`
 * hands its own `serverEvents`: `const events = serverEvents<TracklineEvents>()`, then `events.useEvent('issues.changed', ...)`
 * in a component or `events.on('issues.changed', ...)` outside one.
 */
export function serverEvents<Events extends object>(): ServerEventHooks<Events>;

/**
 * Runs once this window lets go of the extension: a person turns it off or removes it, or `extension dev` loads a new
 * build. Not when the window closes or reloads. Ruimte does not wait for a promise it answers.
 */
export function onDispose(listener: () => void | Promise<void>): void;
/**
 * {@link useServerEvent} outside a component, such as at the top of `client/index.ts`. It follows the machine in front
 * as the window moves to another, and stops with the extension. Answers how to stop.
 */
export function onServerEvent<Payload = Json | undefined>(name: string, listener: (payload: Payload) => void): () => void;
/**
 * The data of the node a component draws, and what changes it. The setter takes the next data, or a function that makes it
 * from the data as it is then, and answers false where it wrote nothing: `server/`, an agent or another window changed the
 * data since this component drew, so the next data was made from data that is gone. A function never meets that, so hand one over
 * where two components of one node may write in the same moment: the one that writes last would else answer false.
 */
export function useNodeData<Data>(): [Data, (next: Data | ((last: Data) => Data)) => boolean];
/**
 * Where a key lives: `computer` on this computer, shared by its windows; `machine` on the machine that runs `server/`, whose
 * `storage.machine` reads the same key; `project` on the machine in front, for the project in front alone. `server/` runs on
 * the machine in front, except in an app without a machine of its own, which runs it on a small machine beside itself. Outside
 * a component, `storage` reads and writes each scope by the same name.
 */
export type StorageScope = 'computer' | 'project' | 'machine';
/**
 * A key of {@link storage}, drawn again when anyone changes it. It reads `initial` for a key nobody wrote, and in the scopes of the
 * machine also until the machine answered. The setter takes the next value, or a function that makes it from the last one, which
 * waits for that answer first, so it never builds on `initial` over a value that was there. A write lands where the component drew:
 * after the window went to another project or machine, a setter of an earlier draw still writes to that earlier one. A write that is
 * refused goes back to what was kept, and the person reads why.
 */
export function useStorage<Value>(key: string, initial: Value, scope: StorageScope): [Value, (next: Value | ((last: Value) => Value)) => void];
/**
 * What an extension keeps outside a component, by the scopes of `useStorage`, which reads and writes the same keys. No
 * key or password: those go to `secrets` of `server/`, since every page that loads the extension reads its storage.
 */
export const storage: {
    /** Every window of this computer shares it. `set` also answers `limit` when the computer has no room left for it. */
    computer: KeyStore;
    /**
     * The machine that runs `server/`, whose `storage.machine` reads the same keys: the machine in front, or the small one of an
     * app without a machine of its own. `watch` follows it as the window goes to another machine.
     */
    machine: KeyStore;
    /**
     * The machine in front, for the project in front when it is called; with none, a call answers `no-project`. `watch`
     * follows the machine and the project in front.
     */
    project: KeyStore;
};
/** The project in front. On the start screen, where none is open, its `id` and `name` are empty and its `folder` is null. */
export function useProject(): ProjectInfo;
/** The project in front outside a component, such as in a listener or a timer. Null on the start screen, where none is open. */
export function currentProject(): ProjectInfo | null;
/**
 * The calls of one project, for work that goes on past an `await` while a person may go elsewhere:
 * `const { files, git } = inProject(context.project)`. The same areas as those of this module, which always mean the project in
 * front when they are called. Here a call answers `unavailable` once that project is no longer in front, and none ever reaches
 * another one; `open`, `focus`, `select` and `reveal` then do nothing.
 */
export function inProject(project: ProjectRef): ClientProjectApi;
/** The view in front, or null while there is none. */
export function useActiveView(): ViewRef | null;
export function useViews(): ViewInfo[];
export function useSelection(): NodeInfo[];
/** What a person selected in an editor, as it stands there, saved or not. Lines and columns count from 1, and the end is just after the last character. */
export interface EditorSelection {
    /** Relative to the project folder, with `/` between names, as `files` takes it. */
    path: string;
    line: number;
    column: number;
    endLine: number;
    endColumn: number;
    /** Empty while there is only a caret. */
    text: string;
}

/**
 * Needs `editor.read`. The selection of the editor a person was in last, which it stays while they click in a panel
 * of yours, and the main one of several. It draws again only when the selection changes. Null without an editor in the view in
 * front, on a touch device, which shows a file without an editor, and for a file `files` could not read: one outside the project
 * folder, also through a symlink, or in `.git` or `.ruimte`. It reads only, and no part of the API changes the text or the selection.
 */
export function useEditorSelection(): EditorSelection | null;
export function useNode(node: NodeRef): NodeInfo;
export function useNodes(filter?: (node: NodeInfo) => boolean): NodeInfo[];

/** A part of a canvas, in its own coordinates. */
export interface CanvasArea {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** What a person sees of a canvas: what is on screen, how far it is zoomed, and whether they move something or aim a line. */
export interface CanvasView {
    visible: CanvasArea;
    zoom: number;
    gesture: 'none' | 'move' | 'line';
}

/**
 * The view of the canvas a surface draws on, or of the one in front. It draws again only when what `select` answers changes,
 * compared with `Object.is`, so answer a number or a word, or the view itself, which stays the same object until it changes.
 */
export function useCanvasView<Value>(select: (view: CanvasView) => Value): Value;
/** Whether a node of the canvas a surface draws on is on screen, or close enough to come in at the next move. */
export function useInView(node: NodeRef): boolean;
/** The color an accent of Ruimte is drawn in, as `#rrggbb`. */
export function nodeColorValue(color: NodeColor): string;
/**
 * Words from `locales/<language>.json`, English as the fallback, and every number and date through `format`. A key with dots
 * reads into nested objects, `{{name}}` takes a value, and with a number `count` a key reads `<key>_one` or `<key>_other`,
 * as the language counts.
 */
export function useLocale(): {
    language: string;
    t(key: string, values?: Record<string, string | number>): string;
    format: LocaleFormat;
};

/** Numbers, dates and spans of time as Ruimte writes them, in the language and region the person chose. */
export interface LocaleFormat {
    /** A whole number, such as `1,234`. */
    formatNumber(value: number): string;
    /** A number with at most one decimal, so `4.25` is `4.3` and `42` stays `42`. */
    formatDecimal(value: number): string;
    /** A percentage, so `25` is `25%`, with one decimal below 10. */
    formatPercent(value: number): string;
    /** An amount in an ISO 4217 currency, such as `USD`. */
    formatMoney(value: number, currency: string, maximumFractionDigits?: number): string;
    /** A size in bytes, such as `1.2 MB`; `whole` drops the decimal. */
    formatBytes(bytes: number, whole?: boolean): string;
    /** A length of time in milliseconds at its coarsest unit: `40 s`, `12 min`, `1.5 h`. */
    formatDuration(ms: number): string;
    /** How long ago, from the milliseconds since then, in the person's language. */
    formatAgo(ms: number): string;
    formatDateTime(at: Date | number, options: Intl.DateTimeFormatOptions): string;
    /** The time of day. */
    formatClock(at: Date | number, timeZone?: string): string;
    /** The day, without the year. */
    formatDay(at: Date | number, timeZone?: string): string;
    formatDayWithYear(at: Date | number, timeZone?: string): string;
    /** The day and the time of day. */
    formatDayClock(at: Date | number, timeZone?: string): string;
    formatWeekday(at: Date | number, width?: 'short' | 'long'): string;
    /** The time of day for a moment today, else the day and the time of day. */
    formatMoment(at: Date | number, now?: Date | number): string;
}

/** What a client hears: what happens in the project in front, and what this window shows of it. */
export interface ClientEvents extends ProjectEvents {
    /**
     * What a person has selected on the canvas in front, also when another canvas comes in front with another selection. Empty
     * once a view that is no canvas comes in front.
     */
    'selection.changed': { nodes: NodeInfo[] };
    /** The view in front is another one; null while no view is in front. */
    'view.opened': { view: ViewRef | null };
}

/**
 * Follows an event of the window. One that needs a permission the manifest does not ask for is never heard, and the reason
 * shows in the terminal of `ruimte extension dev`, as the machine does for `onEvent` of `server/`. As there, a project already
 * open when you start to follow `project.opened` comes first, a moment later. A listener that throws, or refuses the promise it
 * answers, shows in that terminal too, and every other one still hears.
 */
export function useEvent<Name extends keyof ClientEvents>(name: Name, listener: (event: ClientEvents[Name]) => void): void;
/** The same as `useEvent` outside a component. Answers how to stop. */
export function onEvent<Name extends keyof ClientEvents>(name: Name, listener: (event: ClientEvents[Name]) => void): () => void;
/** Needs `agents.status`. Every agent of the project in front, as `agents.list` answers them, drawn again when one changes. */
export function useAgents(): ProjectAgent[];
/**
 * Needs `agents.status`. The agent of a node, or of a chat or terminal open as a view of its own, by its id. Null
 * where none runs, such as in a terminal whose command is no agent.
 */
export function useAgent(target: NodeRef | ViewRef): AgentInfo | null;
/** Needs `agents.status`. The sub-agents a chat has at work now, oldest first; none for any other node. */
export function useSubagents(chat: NodeRef | ViewRef): SubagentInfo[];
/**
 * The agents a person can start on the machine in front, by the `provider` that names each, with the name a person reads.
 * Needs no permission, since it holds only the id and name of each CLI the machine offers and nothing of what runs.
 */
export function useProviders(): { id: string; name: string }[];

/** Needs `usage.read`. The plan windows, as `usage.limits` answers them. `used` runs from 0 to 1. */
export function useUsageLimits(): { provider: string; plan: string | null; windows: { label: string; used: number; resetsAt: number | null }[] }[];

/** A file the person picked with `host.pickFile`: its name, its bytes and, where the dialog says, its path. */
export interface PickedFile {
    name: string;
    bytes: Uint8Array;
    path?: string;
}

/**
 * What `host.render` draws. `file` is a file of the project, as it is saved, drawn as Ruimte shows it: markdown with its
 * frontmatter, pictures and diagrams, code as a code block, or a picture; an HTML file or one that is no text is not
 * drawn. Needs `files.read`, which covers every picture the file names, and each of those must be inside the project
 * too, so a picture on the web fails the render. `component` is a component of the extension's own, drawn with `props`;
 * it signals what it still waits on with `data-render-pending` on an element. `html` is markup, cleaned of scripts,
 * handlers, frames and anything it would fetch before it is drawn; its styles hold only for itself, and global rules
 * such as `@font-face` and `@page` are left out. A document has no controls, so buttons, menus and fields of text are
 * left out of both with what they say, and a checkbox stays as a mark.
 *
 * `node` and `view` are a node on any canvas of the open project, or one of its views, drawn whole whatever is selected
 * in it. Both need `context.read`, and then what the kind reads: a file node or view and a note `files.read` too, for
 * the pictures their markdown names, a drawing or a diagram nothing more; a call short of any of them answers
 * `permission-denied` before anything is drawn. A file or a note renders to `pdf`, `png` and `html`, a drawing or a
 * diagram to `png` and `svg`, and a chat, a node or a view of its own, to `pdf`, `png` and `html` with `chats.read` and
 * `files.read`: its whole thread as the machine keeps it, never only what its view shows, drawn as the chat draws it.
 * Its plans come first as lists of their steps, then what the person and the agent wrote, each tool call as the one
 * line of its row, a question with its answer and a sub-agent as one line with its title; no output of a tool, id or
 * usage. A chat node on another machine is read there while this window is connected to it, and answers `unavailable`
 * otherwise, as a chat on a machine older than 0.33.0 does. A picture in a chat on the web or outside the project is a
 * placeholder, "Image not included" with its alt text, where a file or a note answers `outside-project`. Every other kind answers
 * `unavailable`, naming it. A PNG of a file, a note or a chat wears the node's padding, and a PNG or a PDF of a note
 * lies on its own paper in the theme asked, the margins of each page too.
 *
 * A canvas `view` is every node on it, and `nodes` some nodes of one canvas, such as a selection, in its stacking order
 * and where they stand on it, with the lines between them, whatever part of it is in sight or selected. Either needs
 * `context.read` and what each node on it reads, so one file or note needs `files.read` and one chat `chats.read` and
 * `files.read`, asked before anything is drawn, and only the nodes it asked for are drawn. A chat on it shows the end of
 * its thread, as much as its frame holds, as on the canvas, and a file the beginning it shows. A node of a kind that
 * does not render, such as a terminal, is drawn as its frame and title alone and asks nothing. So is a node it cannot
 * draw, such as a PDF, a file outside the project, gone or too large, a chat it cannot read, or a note with a picture on
 * the web, with a line that says why, so the rest is drawn. A missing permission or a timeout still fails the whole
 * call. It renders to `png`, one pixel per unit of the canvas times `scale`, also wider than 8192 units within the bounds
 * of a PNG, so lower `scale` for a wide canvas. It renders to `svg` only while every node is a drawing, a diagram or a
 * group, each in an `<svg>` of its own with its own `viewBox`; any other node answers `unavailable`. A canvas `view`
 * also draws the free texts and lines drawn on it, which `nodes` leaves out, since it names nodes alone.
 */
export type RenderTarget<Props = {}> =
    | { file: string }
    | { component: LazyComponent<Props>; props?: Props }
    | { html: string }
    | { node: NodeRef }
    | { nodes: NodeRef[] }
    | { view: ViewRef };

/** The page a render or print is laid out on: A4 portrait with margins unless it says otherwise. */
export interface RenderPage {
    size?: 'A4' | 'A3' | 'Letter' | 'Legal';
    orientation?: 'portrait' | 'landscape';
    /** `none` prints edge to edge. */
    margins?: 'default' | 'none';
}

/** How `host.print` draws its target: as `host.render` does, with no format to choose. */
export interface PrintOptions {
    /** The theme the document is drawn in, whatever the window's own. The window's by default, and light for a print. */
    theme?: 'light' | 'dark';
    /** For a `pdf`, an `html` document and a print only. */
    page?: RenderPage;
    /**
     * Rules after Ruimte's own print rules, so they win. They go in as given, so a URL in them stays in an HTML document.
     * Not for a drawing or a diagram, which bring their own look.
     */
    css?: string;
    /** The title of the document. The file's name for a file. */
    title?: string;
}

export interface RenderOptions extends PrintOptions {
    /**
     * `pdf` for the bytes of a PDF, `png` for a picture, `svg` only for a drawing, a diagram or a canvas of
     * those, which are vectors, and `html` for the document itself as UTF-8. A format this Ruimte does not know answers
     * `unavailable`.
     */
    format: 'pdf' | 'png' | 'svg' | 'html';
    /**
     * For a `png` only: the width a document lays out at, in CSS pixels from 1 to 8192. A node's own width by default,
     * else 800. A drawing, a diagram or a canvas is as large as what it holds.
     */
    width?: number;
    /** For a `png` only: image pixels per CSS pixel, from 0.5 to 4, whatever the screen's density. 2 by default. */
    scale?: number;
    /** Stops the render, waiting or drawing, which then answers `cancelled`; hand it the signal of `host.busy`. */
    signal?: AbortSignal;
}

/**
 * The toast of one `host.busy`, which turns into the result of its work. Only the first outcome counts, and one after the
 * work ended or the extension went shows nothing. A person who closed the toast meanwhile still sees its outcome.
 */
export interface BusyToast {
    done(text: Text): void;
    fail(text: Text): void;
}

export const host: {
    /**
     * Marks work that is no action as busy: a spinner on `nodes` until it is done, which also stops it through the signal.
     * With `toast` its title stands in a toast with a spinner too, which `run` gets to turn into a result. It goes by itself
     * when the work ends or throws without one. An older Ruimte shows no toast and hands `run` none, so call it as
     * `toast?.done()` and say the result with `host.notify` where it is undefined.
     */
    busy<Value>(
        work: { title: Text; nodes?: NodeRef[]; toast?: boolean },
        run: (signal: AbortSignal, toast?: BusyToast) => Value | Promise<Value>
    ): Promise<Value>;
    notify(text: Text, options?: { tone?: 'neutral' | 'error'; action?: { title: Text; run(): void } }): void;
    /** A folder the person picks, by its path; null when they closed the picker. Only the desktop app picks one; a browser answers `unavailable`. */
    pickFolder(initial?: string): Promise<Result<string | null>>;
    /**
     * Writes `bytes` to a file on this computer, where the person points the save dialog that suggests `name`, and
     * answers its path, or null when they canceled. The file takes its name only once every byte is written, so a save
     * that breaks off leaves a file that was there as it was. At most 32 MiB, past which it answers `limit`. Only the
     * desktop app has the dialog: in a browser it answers `unavailable`. Throws for a `name` that is a path or longer
     * than 200 bytes in UTF-8.
     *
     * With `announce`, the toast `host.busy` gave you, Ruimte turns that toast into "Saved report.pdf" itself, under the name
     * the person chose, with a button that shows the file in Finder, Explorer or Files where the desktop app can. Do this
     * before the work of that `busy` ends. A canceled dialog or a failure leaves the toast to you, and a toast that has its
     * outcome keeps it. An older Ruimte ignores `announce`. Throws for any other toast.
     */
    saveFile(file: { name: string; bytes: Uint8Array; mime: string; announce?: BusyToast }): Promise<Result<string | null>>;
    /**
     * Reads a file the person picks in the open dialog, of these `extensions` (without a dot) or any, once, with no
     * lasting access to it. Null when they canceled. Only a regular file, also one a picked link leads to, and at most
     * 32 MiB, past which it answers `limit`. A file it may not read, or one gone before the read, answers `refused`. `path`
     * is where it lies on this computer, for what a person reads only. Only the desktop app has the dialog: in a browser it
     * answers `unavailable`.
     */
    pickFile(options?: { extensions?: string[] }): Promise<Result<PickedFile | null>>;
    /**
     * Draws `target` out of view in this window, waits until it settled (pictures, fonts, diagrams and whatever the
     * component marks `data-render-pending`) and answers the bytes of the PDF, PNG, SVG or HTML document, writing
     * nothing. `html` is one self-contained document in UTF-8: the fonts it uses and every picture come along as data
     * URLs, its CSP lets nothing run or load, and it names no address of Ruimte, the machine or a local path, so it opens
     * offline as it is. A file, a note and a chat render to `html`; a drawing, a diagram and a canvas, whose `svg` is
     * what they are, answer `unavailable`. A file outside the project, or one that names a picture outside it or on the
     * web, answers `outside-project`, where a chat draws a placeholder; a file that is HTML or no text `unavailable`; a
     * node or view not in the open project `not-found`; what does not settle within 30 seconds, or does not print within
     * 30 more, `timeout`; content that failed, such as a diagram that cannot be drawn or a component that throws,
     * `failed`; and a document or file past 32 MiB, or a PNG past 32 million pixels or longer than 16384 pixels on a side
     * (its width or height times `scale`), `limit`. A window renders one document at a time with two waiting, so a call
     * takes about a minute at most, and one that waits behind two others up to about two. A call while three are going
     * answers `limit` at once, so render a batch one after another. A print whose dialog is open is not one of them: a
     * render runs past it. Only the desktop app prints and captures a document. In a browser, or a desktop app from
     * before it, a PDF and a PNG of anything but a drawing or a diagram answer `unavailable`, as does a format this
     * Ruimte does not know; `html` works in a browser too. Throws for a target or options of the wrong shape.
     */
    render<Props = {}>(target: RenderTarget<Props>, options: RenderOptions): Promise<Result<Uint8Array>>;
    /**
     * Draws `target` as `host.render` does and hands the document to the system's print dialog, answering true once the
     * person printed it and false when they closed the dialog. The time the dialog is open does not count against
     * the 30 seconds to print, and an open dialog holds up no `render`: renders of this window run and count as before
     * while the person takes their time, and only another print waits until the dialog closed. The dialog stays when the
     * window turns to another project. One that got no answer within 15 minutes is closed, and the call answers `failed`
     * saying so. Answers what `render` answers to a `pdf` otherwise, so a node or a view prints when it renders to a
     * `pdf` (a file, a note, a chat) and any other kind answers `unavailable`; so does a browser, where there is no print
     * dialog for a document of its own, and a desktop app from before it. Throws for a target or options of the wrong
     * shape.
     */
    print<Props = {}>(target: RenderTarget<Props>, options?: PrintOptions): Promise<Result<boolean>>;
    openSettings(): void;
    confirm(options: { title: Text; body: Text; danger?: boolean }): Promise<boolean>;
    /** `masked` hides what the person types, for a key or a password. Null when the person dismissed it. */
    prompt(options: { title: Text; placeholder?: Text; initial?: string; masked?: boolean }): Promise<string | null>;
    /** The item the person picked, also where two have the same label. Null when they dismissed it. */
    pick<Item>(options: { title: Text; items: readonly Item[]; label(item: Item): Text }): Promise<Item | null>;
    openUrl(url: string): void;
    /**
     * Puts text on the clipboard, or formats of one thing on the clipboard as one entry, so a paste takes the richest its target reads: `text` for
     * a plain field, `html` for a document or a mail, `png` for an image app. Give at least one. `html` is cleaned first
     * as HTML from outside: no scripts, handlers, frames, forms, outside pictures or links other than the web, a mail or
     * a place in the document. Without `text`, the text of the cleaned `html` goes along. `png` is checked from its header:
     * bytes that are no PNG throw, and more than 32 megapixels answers `limit`, as does any format past 32 MiB.
     *
     * Answers `unavailable` where this window cannot copy a format, or for a format this Ruimte does not know, and
     * `refused` when the browser or the system will not let it write, such as from a window without focus. Needs no
     * permission. Throws for content of the wrong shape.
     */
    copy(content: string | ClipboardContent): Promise<Result<void>>;
};

/** What `host.copy` puts on the clipboard at once, each format optional. */
export interface ClipboardContent {
    text?: string;
    html?: string;
    /** The bytes of a PNG image. */
    png?: Uint8Array;
}

/** {@link ProjectFiles} says what each needs and answers; `open` needs no permission. */
export interface ClientFiles extends ProjectFiles {
    /**
     * Opens a file of the project in an editor, or in a viewer an extension registered for it, and goes to `at` where that shows
     * lines. The machine follows the path past any symlink first, without reading the file, so one that leads out of the project
     * answers `outside-project`.
     */
    open(path: string, at?: Pick<TextPosition, 'line'> & Partial<TextPosition>): Promise<Result<void>>;
}

/** {@link ProjectGit} says what each needs and answers; `openDiff` needs no permission. */
export interface ClientGit extends ProjectGit {
    /**
     * Opens what changed in one file of the working tree, or in the index with `staged`, as a click in the changes panel does: in
     * Ruimte's own diff view, or in a viewer an extension registered for it. A file in a conflict opens the conflict. It takes a
     * `path` as `diff` does and answers `refused`, `outside-project` and `not-found` where `diff` would.
     */
    openDiff(path: string, options?: { repository?: string; staged?: boolean }): Promise<Result<void>>;
}

/** The project's Output. `open` needs no permission and only moves what this window shows. */
export interface ClientArtifacts extends ProjectArtifacts {
    /** Opens something in Output as a tab, at its latest version or at `version`. Answers `not-found` when it is not there. */
    open(artifact: ArtifactRef, options?: { version?: ArtifactVersionRef }): Promise<Result<void>>;
}

/** `open` and `focus` need no permission and only move what this window shows. */
export interface ClientViews extends ProjectViews {
    /**
     * Needs `views.write`. A person confirms first, and what runs in the view ends with it; the answer is false when they kept
     * the view. They can still take it back for a moment.
     */
    remove(view: ViewRef): Promise<Result<boolean>>;
    open(view: ViewRef): void;
    /** Hands the keyboard to a view on screen: a chat's open question, or else its field to write in, or a terminal. */
    focus(view: ViewRef): void;
}

export interface ClientAgents extends ProjectAgents {
    /**
     * Needs `agents.run`. The same as `run`, in pieces as the CLI writes them. A failure is the last piece, and so is
     * `cancelled` once `signal` aborts, with no piece of text after it.
     */
    stream(prompt: string, options?: AgentRunOptions): AsyncIterable<Result<{ text: string }>>;
    /**
     * A person asks to see a chat you started with `hidden`, such as from "Needs you": bring the view that draws it in front with
     * {@link views.open} and show that chat. Without a listener, the chat opens as a view of its own. Answers how to stop.
     */
    onShow(listener: (chat: NodeRef) => void): () => void;
}

/** `select` and `reveal` need no permission and only move what this window shows. */
export interface ClientCanvas extends ProjectCanvas {
    /**
     * Needs `canvas.write`. Removes nodes and loose texts of the canvas in front. A person confirms first; the answer is false when
     * they kept them, and `not-found` when none of them is on that canvas.
     */
    remove(items: (NodeRef | TextRef)[]): Promise<Result<boolean>>;
    select(nodes: NodeRef[]): void;
    /** Moves the camera to a node, and opens the canvas it is on when another view is in front. */
    reveal(target: NodeRef): void;
}

/** The project API in this window, with what only `client/` has. Each area is an export of its own, for the project in front. */
export interface ClientProjectApi extends ProjectApi {
    files: ClientFiles;
    git: ClientGit;
    artifacts: ClientArtifacts;
    views: ClientViews;
    agents: ClientAgents;
    canvas: ClientCanvas;
}

export const files: ClientFiles;

export const git: ClientGit;
export const worktrees: ProjectWorktrees;
export const chats: ProjectChats;
export const plans: ProjectPlans;
export const processes: ProjectProcesses;
export const usage: ProjectUsage;
export const providers: ProjectProviders;
export const launches: ProjectLaunches;
export const routines: ProjectRoutines;
export const artifacts: ClientArtifacts;
export const browser: ProjectBrowser;
export const devices: ProjectDevices;
export const terminals: ProjectTerminals;
export const database: ProjectDatabase;
export const language: ProjectLanguage;
export const context: ProjectContext;
export const drawings: ProjectDrawings;
export const diagrams: ProjectDiagrams;

export const views: ClientViews;
export const agents: ClientAgents;
export const canvas: ClientCanvas;
