import type { ComponentType } from 'react';
import type {
    CanvasArea,
    CanvasView,
    ClientEvents,
    ClipboardContent,
    ContextOf,
    EditorDecoration,
    EditorSelection,
    PickedFile,
    PrintOptions,
    RenderOptions,
    RenderTarget,
    Returned,
    SlotContexts,
    SlotName,
    useUsageLimits
} from './client';
import type {
    AgentInfo,
    AgentRunOptions,
    AgentStartOptions,
    ExtensionErrorCode,
    ExtensionNode,
    Json,
    NodeColor,
    NodeInfo,
    NodePatch,
    NodePlace,
    NodeRef,
    ProjectApi,
    Result,
    SettingValue,
    StartedWorktree,
    Text,
    TurnRef,
    VersionedBytes,
    VersionedText,
    ViewInfo,
    WriteBytesOptions,
    WriteOptions
} from './project';
import type {
    FileProblems,
    LanguageServer,
    LaunchDescription,
    LinuxArch,
    LinuxRuntime,
    MachineCandidate,
    MachineStart,
    Notification,
    ProjectInfo,
    ProjectRef,
    ReferenceItem,
    ServerEvents,
    SpawnDescription
} from './server';

type Answer<Value> = Value | Promise<Value>;

type CallPath = { [Area in keyof ProjectApi & string]: `${Area}.${keyof ProjectApi[Area] & string}` }[keyof ProjectApi & string];

type CallAt<Path extends CallPath> = Path extends `${infer Area extends keyof ProjectApi & string}.${infer Name}`
    ? ProjectApi[Area][Name & keyof ProjectApi[Area]]
    : never;

type AnswerTo<Call> = Call extends (...args: infer Args) => Promise<Result<infer Value>> ? (...args: Args) => Answer<Value> : never;

/** The calls whose answer a test writes in another shape than their type. */
interface ReshapedAnswers {
    /** With `{ version: true }` a plain text answer reads as version `1`. */
    'files.readText'?(path: string, options?: { version?: boolean }): Answer<string | VersionedText>;
    /** The bytes of the file; more than 32 MiB answers `limit`. With `{ version: true }` plain bytes read as version `1`. */
    'files.readBytes'?(path: string, options?: { version?: boolean }): Answer<Uint8Array | VersionedBytes>;
    /** The version it wrote; `2` without one. */
    'files.write'?(path: string, text: string, options?: WriteOptions): Answer<string | void>;
    /** A copy of the bytes as they were handed over, and the version it wrote; `2` without one. More than 32 MiB answers `limit` before it is asked. */
    'files.writeBytes'?(path: string, bytes: Uint8Array, options?: WriteBytesOptions): Answer<string | void>;
    /** `signal` aborts once the extension lets go of the call, as the CLI on the machine stops then. */
    'agents.run'?(prompt: string, options: AgentRunOptions & { signal: AbortSignal }): Answer<{ text: string }>;
    /** The chat it started. A `worktree` the options ask for is made up when this leaves it out. */
    'agents.start'?(options?: AgentStartOptions): Answer<NodeRef & { worktree?: StartedWorktree | null }>;
    /** The turn the message starts; one of its own that starts at once without one. */
    'chats.send'?(chat: NodeRef, text: string): Answer<{ turn: TurnRef; queued: boolean } | void>;
    'canvas.ownNodes'?(options?: { type?: string }): Answer<ExtensionNode[]>;
    'canvas.createNode'?(type: string, options?: NodePlace & { data?: Json; dataVersion?: number; title?: string }): Answer<NodeRef>;
    'canvas.update'?(node: NodeRef, patch: NodePatch): Answer<void>;
}

type PlainAnswers = { [Path in Exclude<CallPath, keyof ReshapedAnswers | 'files.watch'>]?: AnswerTo<CallAt<Path>> };

/**
 * What a call of the project answers in a test, by its path: `'git.status': () => status`. It gets the arguments the extension
 * gave and returns the value; throw `refusal(code, message)` to answer a failure. The permission, the arguments and the project
 * folder are held first, as in Ruimte. Without an answer here a call answers from the project of the test: its canvases, views,
 * `files`, terminals and chats, whose text is the `text` of their node, and the worktrees a call made, which `worktrees.list`
 * answers beside those of a test. What is not in there, such as git, launches or a database, answers `unavailable`.
 */
export interface TestProjectAnswers extends ReshapedAnswers, PlainAnswers {}

/** A node of the project a test starts with. Only `id` is needed: a node is a note on the first view unless it says otherwise. */
export interface TestNode {
    id: string;
    kind?: string;
    title?: string;
    /** What an agent reads of it: a note's text, a terminal's screen or a chat's thread. */
    text?: string;
    color?: NodeColor | null;
    bounds?: { x: number; y: number; width: number; height: number };
    /** A collapsed group hides it. */
    hidden?: boolean;
    /** The id of the view it is on. */
    view?: string;
    linkedTo?: string[];
    /**
     * A chat or a design always has an agent. A terminal has one only with this, which says its CLI runs there. Its `provider` is
     * null unless this names one.
     */
    agent?: Partial<AgentInfo>;
    /** What `useSubagents` reads of a chat. */
    subagents?: TestSubagent[];
    path?: string;
    url?: string;
    /**
     * A node of this extension, by the id it gave `defineNode`, with what `useNodeData` reads. `dataVersion` is the version
     * that stored `data`: below the definition's own, `render` moves it up through `migrate` first, as Ruimte does.
     */
    extension?: { type: string; data?: Json; dataVersion?: number };
}

/** A sub-agent at work for a chat: running unless it says otherwise, and `node` the id of the node of a task's child. */
export interface TestSubagent {
    status?: 'running' | 'paused';
    node?: string;
}

/**
 * What the machine and the person answer the client in a test: the calls of the project by their path, and what the person does in
 * a dialog. The clipboard, storage and settings are the test host's own.
 */
export interface TestHostAnswers extends Omit<TestProjectAnswers, 'usage.limits'> {
    /** How the person answers `host.confirm` and the questions before `canvas.remove`, `views.remove` and `files.remove`. Yes by default. */
    confirm?: boolean | ((options: { title: string; body: string }) => boolean);
    /** Null, by default, is a dismissed prompt. */
    prompt?: string | null | ((options: { title: string; placeholder?: string; initial?: string; masked?: boolean }) => string | null);
    /**
     * The item the person picks: its label, as `label` wrote it, or its place in the list from 0, which tells items with the same
     * label apart. Null, by default, is a dismissed picker.
     */
    pick?: string | number | null | ((options: { title: string; labels: string[] }) => string | number | null);
    /** The path of the folder the person picks for `host.pickFolder`; null is a closed picker. Unanswered, it answers `unavailable`, as in a browser. */
    pickFolder?: string | null;
    /**
     * Where the person saves what `host.saveFile` hands the dialog, as a path; null is a canceled dialog. Unanswered, it
     * answers `unavailable`, as in a browser.
     */
    saveFile?: string | null | ((file: { name: string; mime: string; size: number }) => string | null);
    /** The file the person picks in the dialog of `host.pickFile`; null is a canceled dialog. Unanswered, it answers `unavailable`, as in a browser. */
    pickFile?: PickedFile | null | ((options: { extensions: string[] }) => PickedFile | null);
    /**
     * The bytes of the document Ruimte makes for `host.render`, the PDF, PNG or SVG, or the HTML document in UTF-8, which
     * the test host does not draw itself, handed the target and options as the extension gave them; throw
     * `refusal(code, message)` for a render that fails, such as `timeout`. Unanswered, it answers `unavailable`, as in a
     * browser. The permissions and the project folder are held first, as in Ruimte: a `node`, the `nodes` or a `view` is
     * looked up in the host, `not-found` when it holds none, and asks what its kind reads, a canvas or `nodes` what each
     * node on it reads too, and a kind or format that does not render, an SVG of a canvas with a node that is no drawing,
     * diagram or group, or `nodes` of two canvases answers `unavailable` before this is asked.
     */
    render?(target: RenderTarget<unknown>, options: RenderOptions): Answer<Uint8Array>;
    /**
     * The person in the print dialog of `host.print`, handed the target and options as the extension gave them: return
     * once they printed, or false for a dialog they closed. Throw `refusal(code, message)` for a print that fails. Unanswered, it
     * answers `unavailable`, as in a browser. The permissions and the project folder are held first, as for `render`, and a node or a view of a kind that does not render to a `pdf` answers `unavailable` before this is
     * asked.
     */
    print?(target: RenderTarget<unknown>, options: PrintOptions): Answer<boolean | void>;
    /**
     * What the clipboard does with a `host.copy`, which takes it by default, as the desktop app does. Throw
     * `refusal('refused', ...)` for a window without focus or `refusal('unavailable', ...)` for one that cannot hold a format.
     */
    copy?(content: string | ClipboardContent): Answer<void>;
    /** What an overlay closes with, by the id it gave `defineOverlay`. Null, by default, is a dismissed one. */
    overlays?: Record<string, (params: never) => unknown>;
    /**
     * `server/` as `useServer` reaches it: methods that answer, or a test server from `createTestServer`. The host is then a
     * window of that machine. It has the same projects, with their views, nodes, files, terminals and answers, and the same
     * `machine` storage, it hears what `emit` says, and `server/` hears what happens in the project. Without a `project` the host
     * opens the first one of the server; one named by its id is that project, with the views, nodes and files you add here.
     */
    server?: Record<string, (...args: never[]) => unknown> | TestServer<unknown>;
    /**
     * The pieces of the answer, in order. An async iterable is read piece by piece: a throw after some pieces ends the
     * stream with that failure, and `signal` aborts once the extension stops the stream, which then ends with `cancelled`.
     */
    'agents.stream'?(prompt: string, options: AgentRunOptions & { signal: AbortSignal }): Answer<string[]> | AsyncIterable<string>;
    /** The plan windows, as `useUsageLimits` and `usage.limits` both read them. */
    'usage.limits'?: ReturnType<typeof useUsageLimits>;
}

/** The project of a test, with its views and nodes: one canvas and nothing on it, unless it says otherwise. */
export interface TestProjectOptions {
    id?: string;
    name?: string;
    folder?: string | null;
    views?: { id: string; kind?: string; name?: string; icon?: string | null }[];
    nodes?: TestNode[];
    /** Its files by their path in its folder, beside those of the `files` option. */
    files?: Record<string, string | Uint8Array>;
    /** What a call in this project answers, before the `answers` of the test, so two projects can answer the same call differently. */
    answers?: TestProjectAnswers;
}

export interface TestHostOptions {
    /** Over `manifest.json` in the folder the test runs in, such as `{ permissions: {} }` to take every permission away. */
    manifest?: { id?: string; name?: string; permissions?: Record<string, string>; provides?: Record<string, string[]>; proposed?: string[] };
    /**
     * Where the extension came from. `dev-link` by default, as under `ruimte extension dev`; with `installed`, one that uses a
     * proposed part does not load, and `createTestHost` rejects with what a person reads in Settings.
     */
    provenance?: 'dev-link' | 'installed';
    /** `client/index.ts` by default, loaded afresh for this host. */
    entry?: string;
    /** The open project; its first view is in front. Null for no open project. */
    project?: TestProjectOptions | null;
    /** The files of the project by their path in its folder: text, or bytes. Without this only `answers` say what a file holds. */
    files?: Record<string, string | Uint8Array>;
    /** The ids of the selected nodes. */
    selection?: string[];
    machine?: { id: string };
    theme?: 'light' | 'dark';
    /** The language of the person: which `locales/<language>.json` is read, over `en.json`. English by default. */
    language?: string;
    /** What a person set, over the defaults of `defineExtensionSettings`. */
    settings?: Record<string, SettingValue>;
    storage?: { computer?: Record<string, Json>; project?: Record<string, Json>; machine?: Record<string, Json> };
    /** What `useProviders` lists. Claude alone by default. */
    providers?: { id: string; name: string }[];
    /** What `useCanvasView` reads and `useInView` measures against: 1280 by 800 from the origin at 100%, with no gesture, by default. */
    canvas?: { visible?: Partial<CanvasArea>; zoom?: number; gesture?: CanvasView['gesture'] };
    answers?: TestHostAnswers;
}

/** How a slot shows a definition at a place, after its function answered. */
export interface TestSlotShown {
    title: string;
    /** The Lucide name, or null for none. */
    icon: string | null;
    /** True, or the reason a person reads, when it shows but cannot be pressed. */
    disabled: boolean | string;
    badge: string | null;
    order: number;
}

/** A row of a menu as a person sees it. `run` answers as `run` of the test host does. */
export type TestMenuItem = 'separator' | { title: string; checked?: boolean; run(): Promise<Result<void>> } | { title: string; items: TestMenuItem[] };

/** What a test host recorded of a call of the API that answers a Result. */
export interface TestCall {
    /** Its path, such as `canvas.createNote` or `launches.start`. */
    method: string;
    args: unknown[];
    result: Result<unknown>;
}

/** The toast of a `host.busy` with `toast`, as it is now. */
export interface TestToast {
    title: string;
    /** `busy` while the work runs, `done` or `failed` after its first outcome, and `closed` when the work ended without one. */
    state: 'busy' | 'done' | 'failed' | 'closed';
    /** What its outcome says, or null without one: your own text, or "Saved report.pdf" where `announce` wrote it. */
    text: string | null;
    /** `announce` turned it into Ruimte's own word of a save. */
    announced: boolean;
    /** It has the button that shows the saved file, as in a desktop app that can. */
    reveal: boolean;
}

/** Something drawn into the page of a `*.dom.test.tsx` file. Each step lets React finish inside `act` and waits on no timer, so it works under `jest.useFakeTimers()` too. */
export interface TestScreen {
    container: HTMLElement;
    /** What the page says, as a person reads it. */
    text(): string;
    /**
     * What says `text`: a button, link or menu item with exactly that name, by its text or its `aria-label`, else one that holds
     * it, else the innermost other element. Null when nothing does. Throws when more than one is left, and names each.
     */
    find(text: string): HTMLElement | null;
    /** Clicks what `find` finds for `target`, or the element itself. */
    click(target: string | Element): Promise<void>;
    /**
     * Types into the field whose label, placeholder or name is `target`, before one whose label holds it, or into the element
     * itself. In a `<select>` it picks the option with that label or value. Throws when more than one field is left, and names each.
     */
    type(target: string | Element, text: string): Promise<void>;
    /**
     * Waits until `check` neither throws nor answers false, however long the work behind it takes. After 3 seconds it rejects
     * with the last throw, or with what the page says. Fake timers and `clock` do not hold it up.
     */
    until(check: () => unknown): Promise<void>;
    unmount(): void;
}

/** What the extension gave a `define*`, as it gave it. */
export interface TestDefinition {
    id: string;
    title?: Text;
    component?: () => Promise<{ default: ComponentType<never> }>;
    frame?: string;
    [key: string]: unknown;
}

/** A mark in the margin of an editor a test opened, with the id of the decoration that put it there and its last line filled in. */
export interface TestEditorDecoration {
    decoration: string;
    line: number;
    endLine: number;
    kind: EditorDecoration['kind'];
}

/** What a person selects in an editor a test opened: a caret on `line` unless it says more. A test gives the `text`, which is empty without it. */
export type TestSelection = Pick<EditorSelection, 'line'> & Partial<Omit<EditorSelection, 'path'>>;

export interface TestHost {
    /** What the extension defined, in order, with the object each `define*` was given. */
    definitions: { kind: string; definition: TestDefinition }[];
    /** A definition by the id it gave, or a throw that lists the ids there are. */
    action(id: string): TestDefinition;
    menu(id: string): TestDefinition;
    widget(id: string): TestDefinition;
    panel(id: string): TestDefinition;
    view(id: string): TestDefinition;
    node(id: string): TestDefinition;
    card(id: string): TestDefinition;
    overlay(id: string): TestDefinition;
    /** The id of the language `defineLanguage` gave a file with this name or path, or null for a file none of yours covers. */
    languageOf(path: string): string | null;
    /** The icon `defineFileIcon` gave a file with this name or path, by its path in the pack, or null for a file with none of yours. */
    fileIconOf(path: string): string | null;
    /**
     * A file of the project opening in an editor, which asks every `defineEditorDecoration` for its marks, and again after a
     * `refresh()`. `decorations()` is what the margin shows now; wait for an answer with `until` of a screen, or a turn of the
     * event loop. `select()` is the person selecting in it, which `useEditorSelection` reads from the editor they were in last;
     * it answers once every screen drew what it changed. `close()` is the editor going, after which nothing asks for that file.
     */
    openEditor(path: string): { decorations(): TestEditorDecoration[]; select(selection: TestSelection): Promise<void>; close(): void };
    /**
     * What every slot tells at this place, filled with the project, view, machine and theme, and the selection where the place tells
     * it. A `{ id }` of a node of the project becomes its `NodeInfo`.
     */
    context<Place extends SlotName>(place: Place, extra?: Partial<Record<keyof SlotContexts[Place], unknown>>): ContextOf<Place>;
    /** How an action, menu or widget shows at this place, or null where it does not. An unknown place throws. */
    slot<Place extends SlotName>(definition: object, place: Place, extra?: Partial<Record<keyof SlotContexts[Place], unknown>>): TestSlotShown | null;
    /**
     * Presses an action, or the node of a `defineNode`, at this place as a person would: `refused` where it does not show or is
     * disabled, `failed` with what it threw, which also shows the person an error, as in Ruimte. An `AbortError` is the
     * person stopping it, which is no failure.
     */
    run<Place extends SlotName>(definition: object, place: Place, extra?: Partial<Record<keyof SlotContexts[Place], unknown>>): Promise<Result<void>>;
    /** A menu's rows at this place: `refused` where it does not show, `failed` with what its `items` threw. */
    menuItems<Place extends SlotName>(menu: object, place: Place, extra?: Partial<Record<keyof SlotContexts[Place], unknown>>): Result<TestMenuItem[]>;
    /** Hands a client event to `useEvent` and `onEvent`. A test server hears nothing of it; use its own `fire`. */
    fire<Name extends keyof ClientEvents>(name: Name, payload: ClientEvents[Name]): void;
    /** A person asking to see a chat the extension draws, as from "Needs you": calls each `agents.onShow`. */
    showChat(id: string): void;
    /**
     * What `emit` in `server/` says, to `useServerEvent`. Without a payload, the listener hears undefined. An `emit` of a test
     * server under `answers.server` arrives by itself.
     */
    emit(name: string, payload?: Json): void;
    /** Selects these nodes, as a person would, which also fires `selection.changed`. */
    select(ids: string[]): void;
    /** The person picks another language: every title is looked up again, and what reads `useLocale` draws again. */
    setLanguage(language: string): void;
    /** A text as the person reads it, such as the `title` of a definition that names a key of `locales/`. */
    say(text: Text): string;
    /** Changes a setting, as a person would. */
    setSetting(key: string, value: SettingValue): void;
    /** Changes a field of `defineProjectSettings` for the open project, as a person would in the settings of that project. */
    setProjectSetting(key: string, value: SettingValue): void;
    /**
     * The person going to another project of the machine in this window, or to the start screen with null. What the project before it
     * had, such as its views, nodes and `project` storage, is that project's own, and `project.closed` and `project.opened` tell of it.
     * One the machine has already is named by its `id` alone, and is as it was left.
     */
    openProject(project: TestProjectOptions | null): void;
    /**
     * The agent of a node, or of a chat or terminal open as a view of its own, changing what it does as the machine reports it,
     * and draws again what reads it. Null takes a terminal's agent away, as its CLI ending does.
     */
    setAgent(id: string, agent: (Partial<AgentInfo> & { subagents?: TestSubagent[] }) | null): void;
    /** A person panning, zooming or starting a gesture on the canvas, and draws again what reads it. */
    setCanvasView(view: { visible?: Partial<CanvasArea>; zoom?: number; gesture?: CanvasView['gesture'] }): void;
    /** Each view `views.focus` handed the keyboard to, by its id. */
    focused: string[];
    /** Writes a stored value as another window or `server/` would, and draws again what reads it. Undefined deletes the key. */
    setStorage(scope: 'computer' | 'project' | 'machine', key: string, value: Json | undefined): void;
    /**
     * A slow machine: it takes no write of `useStorage` in the `project` and `machine` scope until you call the function this
     * answers, which hands it each one in order. Until then a component draws what it wrote last, as in Ruimte, while `storage`
     * holds what the machine has.
     */
    holdStorage(): () => void;
    /** Makes every write of `storage` and `useStorage` fail with this from now on, such as `refusal('failed', 'The disk is full')`, until null. */
    failStorage(error: Error | null): void;
    /** A file of the project changing on the machine, which calls back each `files.watch` of it or of a folder above it with its path. */
    changeFile(path: string): void;
    /** The connection to the machine dropping and coming back: every answer `.use()` kept is dropped, so what read one asks again. */
    reconnect(): void;
    /** Runs every `onDispose` listener, as the window does when it lets go of the extension, and settles once all did. */
    dispose(): Promise<void>;
    /**
     * Draws a panel, view, node, widget or card, or a component of your own, into the page, and waits for its lazy import and
     * whatever it suspends on. `node` is the id of the node it is drawn for: a `defineNode` needs one, gets it as its `node` and
     * reads it with `useNodeData`. `params` is what a panel or view gets, `context` a widget's. A throw while it draws rejects. Needs a `*.dom.test.tsx` file.
     */
    render(
        drawable: TestDefinition | ComponentType<never>,
        options?: { node?: string; params?: unknown; context?: object; props?: object }
    ): Promise<TestScreen>;
    /**
     * Opens your page of settings and draws it: your component, or each field with its label, which `click` and `type` change as
     * a person does, under its tabs. With `project`, the sections of `defineProjectSettings` for the project in front. Ruimte draws
     * the fields with its own components, and here they are plain inputs. Needs a `*.dom.test.tsx` file.
     */
    renderSettings(of?: 'extension' | 'project'): Promise<TestScreen>;
    canvas: {
        /** Every node of the view in front. */
        nodes(): NodeInfo[];
        /** The nodes of this extension's own, on every canvas of the project, with their data as it is now. */
        ownNodes(): ExtensionNode[];
        /** Each note the extension made, in order. */
        notes(): { id: string; title: string; text: string; color: string | null }[];
        /** Each line between two nodes, in order. */
        links(): { from: string; to: string }[];
        /** Each node the extension made, of any kind, as it is now. */
        created(): NodeInfo[];
        selection(): string[];
        revealed(): string[];
    };
    views(): (ViewInfo & { active: boolean })[];
    /** What `host.notify` said, and each failure a person was shown. */
    notifications: { text: string; detail?: string; tone: 'neutral' | 'error'; action?: string }[];
    /** Each toast of `host.busy`, in order. */
    toasts: TestToast[];
    /** Each question the person was asked, with their answer. A save or file dialog is titled by the name it suggests or the extensions it shows. */
    dialogs: { kind: 'confirm' | 'prompt' | 'pick' | 'folder' | 'save' | 'file'; title: string; body?: string; answer: unknown }[];
    /** What opened: a panel, view or overlay of the extension by its id, a file by its path with the place in it as `params`, a diff by its path with the options as `params`, something in Output by its id, a url, or settings. */
    opened: { kind: 'panel' | 'view' | 'overlay' | 'file' | 'diff' | 'artifact' | 'url' | 'settings'; id?: string; params?: unknown }[];
    /** Each panel's state, by the id it gave `definePanel`. At most one is open, as in the app. */
    panels: Record<string, { title: string; badge: string | null; open: boolean; params: unknown }>;
    /** What `host.copy` copied as text, in order. */
    copied: string[];
    /**
     * Each rich `host.copy` the clipboard took, as the extension handed it over: Ruimte cleans the `html` and adds its text
     * where no `text` was given, which this host does not.
     */
    clipboard: ClipboardContent[];
    /** Each file `host.saveFile` wrote, where the person saved it, in order. */
    saved: { name: string; mime: string; bytes: Uint8Array; path: string }[];
    server: { calls: TestCall[] };
    agents: { calls: TestCall[] };
    /** Every call that answered a Result, in order. */
    calls: TestCall[];
    /** Each terminal `terminals.open` opened, with what `terminals.write` typed into it. Any other terminal refuses a write. */
    terminals: TestTerminal[];
    /** What `useStorage` holds per scope now, changed in place. */
    storage: { computer: Record<string, Json>; project: Record<string, Json>; machine: Record<string, Json> };
    /** Each setting a person set, whether this computer keeps it or the machine. One left at its default is not in it. */
    readonly settings: Record<string, SettingValue>;
    /** Each refusal and failure, as `ruimte extension dev` prints it. */
    logs: string[];
}

/**
 * A client of Ruimte in this process, with a project in memory you seed: it loads `client/index.ts` afresh, records what the
 * extension defines and does, answers what you script and refuses with the permissions of your manifest, in the messages and
 * codes Ruimte gives. What it loaded speaks for it, and a file your test imports itself speaks for the test host created last.
 */
export function createTestHost(options?: TestHostOptions): Promise<TestHost>;

/** What the machine answers `server/` in a test: the calls of `inProject` by their path, and those of the machine itself. */
export interface TestServerAnswers extends TestProjectAnswers {
    /** The pieces of the answer, as {@link TestHostAnswers} takes them. */
    'agents.stream'?(prompt: string, options: AgentRunOptions & { signal: AbortSignal }): Answer<string[]> | AsyncIterable<string>;
    /** Every project of the test by default. */
    'projects.list'?(): Answer<ProjectInfo[]>;
    /** What `machine.linuxRuntime` answers, with `arch` as `server/` gave it. */
    'machine.linuxRuntime'?(options: { arch?: LinuxArch }): Answer<LinuxRuntime>;
}

/** A terminal of the machine of a test. */
export interface TestTerminal {
    id: string;
    /** `extension` for one `terminals.open` opened, the only kind `terminals.write`, `terminals.stop` and `terminals.close` reach. */
    openedBy: 'extension' | 'person';
    /** Set it to true for an agent in the terminal that waits for the person, which refuses a write. */
    needsYou: boolean;
    /** What `terminals.write` typed, in order. */
    written: string[];
    /** Whether its shell ended, as after `terminals.stop`. Nothing is typed into it then. */
    stopped?: boolean;
    /** What `terminals.open` gave it to run, which nothing runs here: fire `terminal.exited` for its end. */
    command?: string;
    /** The terminal profile it runs, by id. */
    profile?: string;
    /** What that profile's `spawn` described when the terminal opened, in a test server. */
    spawn?: SpawnDescription;
    title?: string;
    cwd?: string;
}

export interface TestServerOptions {
    /** Over `manifest.json` in the folder the test runs in, such as `{ permissions: {} }` to take every permission away. */
    manifest?: { id?: string; permissions?: Record<string, string>; provides?: Record<string, string[]>; proposed?: string[] };
    /**
     * Where the extension came from. `dev-link` by default, as under `ruimte extension dev`; with `installed`, one that uses a
     * proposed part does not load, and `createTestServer` rejects with what a person reads in Settings.
     */
    provenance?: 'dev-link' | 'installed';
    /** The project of the test, which `files`, `terminals`, `canvas` and the rest of the test server read. */
    project?: TestProjectOptions & { folder?: string };
    /** More projects the machine has open. A call in one it does not have answers `not-found`. */
    projects?: (TestProjectOptions & { id: string; folder?: string })[];
    /** Terminals that are there already, opened by a person unless one says otherwise. */
    terminals?: (Pick<TestTerminal, 'id'> & Partial<TestTerminal>)[];
    /** The files of the project by their path in its folder: text, or bytes. */
    files?: Record<string, string | Uint8Array>;
    /** `server/index.ts` by default. */
    entry?: string;
    storage?: Record<string, Json>;
    secrets?: Record<string, string>;
    answers?: TestServerAnswers;
    /** The language a title of `locales/` reads in. English by default. */
    language?: string;
}

/** A call of `server/` to the machine, with what it was answered. */
export interface TestAsk {
    /** Its path, such as `canvas.createNote`, `problems.report` or `projects.list`. */
    method:
        | CallPath
        | 'agents.stream'
        | 'notifications.send'
        | 'problems.report'
        | 'problems.clear'
        | 'projects.list'
        | 'languageServers.add'
        | 'machine.linuxRuntime';
    /** The project a call of `inProject` was in, null for one of the machine itself. */
    project: ProjectRef | null;
    args: Json[];
    result: Result<unknown>;
}

type Method<Api, Name extends keyof Api> = Api[Name] extends (...args: infer Args) => Promise<infer Value>
    ? (...args: Args) => Promise<Result<Returned<Value>>>
    : never;

/** A project of the machine of a test, as it is now, whichever side of the extension changed it. */
export interface TestServerProject {
    /** Its terminals: those the options gave, and each one `terminals.open` opened, with what was typed into it. */
    readonly terminals: TestTerminal[];
    /** What the problem sources hold now, as `problems.report` and `problems.clear` left it: per source, the files with problems. */
    readonly problems: { source: string; files: FileProblems[] }[];
    /**
     * Its files, by path, which a write of `server/` changes too. `writeFile` changes one as a person would, or removes it with
     * null, and tells every `files.watch` that follows it.
     */
    readonly files: Record<string, string | Uint8Array>;
    writeFile(path: string, contents: string | Uint8Array | null): void;
    canvas: {
        /** Every node on every canvas of the project. */
        nodes(): NodeInfo[];
        /** The nodes of this extension's own, on every canvas of the project, with their data as it is now. */
        ownNodes(): ExtensionNode[];
        /** Each note the extension made, in order. */
        notes(): { id: string; title: string; text: string; color: string | null }[];
        /** Each line between two nodes, in order. */
        links(): { from: string; to: string }[];
    };
    views(): ViewInfo[];
}

/** The machine of a test. What it has of {@link TestServerProject} is the `project` of the options; `inProject` reads another. */
export interface TestServer<Api> extends TestServerProject {
    /** Another project of the machine: one of `projects`, or one a test host opened. Throws for one it does not have. */
    inProject(project: ProjectRef): TestServerProject;
    /** The folder `server/` has for itself, `machine.dataFolder`. It exists, and goes when the tests are done. */
    readonly dataFolder: string;
    /**
     * Ends `server/` and starts it again, as a new build, a crash or a restart of the machine does: `onDispose` runs, and
     * `server/index.ts` loads afresh over the same `dataFolder`, `storage`, `secrets`, projects and clock. What it defined and
     * scheduled goes, as do its watches and the problems it reported, until it does so again.
     */
    restart(): Promise<void>;
    /** Makes every write of `storage.machine` and `secrets` fail with this from now on, such as `refusal('failed', 'The disk is full')`, until null. */
    failStorage(error: Error | null): void;
    /**
     * Calls a method of `server/index.ts` as the client does: its arguments and answer cross as JSON, an `ExtensionError` answers its
     * code and words, and any other throw `failed`.
     */
    call<Name extends keyof Api & string>(method: Name, ...args: Parameters<Method<Api, Name>>): ReturnType<Method<Api, Name>>;
    /**
     * The project in front of the client `call` calls as, which `callerProject` answers: the test's own until this names another,
     * null for none. A test host under `answers.server` calls as the project it has open.
     */
    callFrom(project: ProjectInfo | null): void;
    /** What `storage.machine` and `secrets` hold now, changed in place. */
    storage: Record<string, Json>;
    secrets: Record<string, string>;
    clock: {
        /** The milliseconds `advance` moved so far. */
        now(): number;
        /**
         * Lets time pass, such as `advance('5m')`: `Date` moves with it, and every `schedule` task that falls due on the way runs at
         * its own time, in order, each waited for. Under `jest.useFakeTimers()` the timers of the test move too. `Date` stands
         * still between two steps, and runs again after the test.
         */
        advance(duration: string | number): Promise<void>;
        /** The computer sleeping this long: `Date` moves, and no `schedule` task or timer runs or comes any closer. */
        sleep(duration: string | number): void;
    };
    /**
     * Hands a machine event to `onEvent`, if the manifest has its permission, as the machine would. `project.opened` comes by
     * itself to each listener for each project open when it starts, as does what an extension does in a project. A test host hears nothing of
     * this; use its own `fire`.
     */
    fire<Name extends keyof ServerEvents>(name: Name, payload: ServerEvents[Name]): void;
    /** What `emit` said, in order. An `emit` without a payload has none here either, as it crosses to a client. */
    emitted: { name: string; payload?: Json }[];
    /** What `server/` asked the machine, in order. */
    asked: TestAsk[];
    /** A text as a person reads it, such as the title a call in `asked` was given. */
    say(text: Text): string;
    /** What `languageServers.add` added. */
    languageServers: LanguageServer[];
    /** What `log` wrote, and every refusal, as `ruimte extension dev` prints it. */
    logs: string[];
    /** A terminal profile `defineTerminalProfile` named, asked as the machine asks it. Throws for one it did not define. */
    profile(id: string): {
        title: string;
        icon?: string;
        available(project?: Partial<ProjectInfo>): Promise<boolean>;
        spawn(context?: { project?: Partial<ProjectInfo>; cwd?: string }): Promise<SpawnDescription>;
    };
    /**
     * A launch source `defineLaunchSource` named, asked as the machine asks it. `list` reads its launches and has the source
     * tell when they change, as the machine does; `changes` counts how often it said so, and `stop` has it stop telling, as
     * when the project closes. A launch the machine would not take is left out, with the reason in `logs`. A `list` that
     * throws rejects with the message a person reads among the launches. Throws for a source it did not define.
     */
    launchSource(id: string): {
        title: string;
        list(project?: Partial<ProjectInfo>): Promise<LaunchDescription[]>;
        stop(project?: Partial<ProjectInfo>): Promise<void>;
        readonly changes: number;
    };
    /**
     * A machine source `defineMachineSource` named, asked as the machine asks it. `list` reads its places, and one the
     * machine would not take is left out, with the reason in `logs`. `start` asks what starts a machine in a place by its
     * id, as the machine does before it holds the start for a person's approval: it answers the description and the lines
     * the source reported, runs nothing, and aborts the signal the source was handed once `signal` aborts. It rejects
     * for a description the machine would not take. Throws for a source it did not define.
     */
    machineSource(id: string): {
        title: string;
        list(project?: Partial<ProjectInfo>): Promise<MachineCandidate[]>;
        start(candidate: string, options?: { project?: Partial<ProjectInfo>; signal?: AbortSignal }): Promise<{ start: MachineStart; reports: string[] }>;
    };
    /**
     * A reference `defineReference` of `server/` named, asked as the machine asks it for `#` in a chat. `list` leaves
     * out a thing the machine would not take, with the reason in `logs`, and `read` answers the text that goes in the
     * prompt. Throws for a reference it did not define.
     */
    reference(id: string): {
        title: string;
        list(project?: Partial<ProjectInfo>): Promise<ReferenceItem[]>;
        read(item: ReferenceItem, project?: Partial<ProjectInfo>): Promise<string>;
    };
    /** A command `defineSlashCommand` of `server/` named, run as the machine runs it for `/` in a chat. Throws for one it did not define. */
    slashCommand(name: string): { description: string; run(args?: string, project?: Partial<ProjectInfo>): Promise<string> };
    /**
     * An agent `defineAgentProvider` described, as the machine takes it: the kind it goes by among the providers, its name,
     * the program Ruimte starts for a chat and the models the picker offers first. Nothing starts here. One whose
     * description the machine does not take is not here, with the reason in `logs`. Rejects for an agent it did not define.
     */
    agentProvider(id: string): Promise<{ kind: string; name: string; protocol: 'acp'; spawn: SpawnDescription; models: { id: string; name: string }[] }>;
    /**
     * A UI source `defineUiSource` named, read as the machine reads it for a block. `name` is what a block writes as
     * `source`, and `description` and `parameters` are what an agent is told. `read` hands over the arguments and the
     * project, and rejects for an answer the machine would not hand a block: one over 32 KB, or a throw. A source whose
     * description or parameters the machine does not take is not here, with the reason in `logs`. Throws for a source
     * it did not define.
     */
    uiSource(id: string): {
        name: string;
        description: string;
        parameters?: object;
        read(args?: Record<string, Json>, project?: Partial<ProjectInfo>): Promise<Json>;
    };
    /**
     * A notification channel `defineNotificationChannel` named, handed a notification as the machine hands it one. What
     * you leave out is filled in: a wait in `project` for the node `node-1`. Answers whether the channel delivered; a throw
     * of the channel answers false with its reason in `logs`, as the machine writes it to the extension's log. When
     * Ruimte tells a channel is the machine's to decide, so nothing here waits. Throws for a channel it did not define.
     */
    notificationChannel(id: string): { title: string; deliver(notification?: Partial<Notification>): Promise<boolean> };
    /** Runs every `onDispose` listener, as a stop of the process does, and settles once all did. */
    dispose(): Promise<void>;
    /** A person choosing a field of `defineProjectSettings` in the settings of a project, the test's own unless it names another. */
    setProjectSetting(key: string, value: SettingValue, project?: { id?: string }): void;
    /** An agent's call of a tool `defineAgentTool` named, by the id it gave, answered in text; in the test's own project unless it names another. */
    tool(id: string): { run(input?: object, context?: { caller?: NodeRef; project?: { id?: string; name?: string; folder?: string } }): Promise<string> };
    /** A person choosing a field of `defineExtensionSettings` with the `machine` scope for this machine. */
    setSetting(key: string, value: SettingValue): void;
    /** What an agent reads of a node of this type along a line, in the test's own project. `node` says more of it than its data. */
    nodeContext(nodeType: string, data: Json, node?: Partial<Omit<ExtensionNode, 'type' | 'data'>>): Promise<{ text: string }[]>;
}

/**
 * Loads `server/index.ts` in this process, against the machine of a test: storage in memory, answers you script and the permissions of
 * your manifest, refused with the messages and codes Ruimte gives. Each test server loads `server/index.ts` afresh, with every file of
 * your project it imports, so no state carries over; a package from `node_modules` loads once. What it loaded speaks for it, and a
 * file your test imports itself speaks for the test server created last.
 */
export function createTestServer<Api = Record<string, (...args: never[]) => Promise<unknown>>>(options?: TestServerOptions): Promise<TestServer<Api>>;

/** A failure for an answer to throw, which `server/` reads as a Result under `code`. */
export function refusal(code: ExtensionErrorCode, message: string): Error;
