/*
 * `createTestHost` of `@ruimte/extension/testing`: a client of Ruimte in a test's own process. It keeps a project in
 * memory, records what an extension defines and does, and decides what the client host decides with the same shared
 * rules (`@ruimte/contracts/extension-client`): the permission of each call, the places of slots, a lazy component, a
 * shortcut and a path in the project. What it cannot know, the machine and the person, a test scripts under `answers`.
 */
import { KeptAnswers } from '@ruimte/contracts/extension-answers';
import {
    EXTENSION_FILE_MAX_BYTES,
    EXTENSION_SLOT_NAMES,
    extensionCallPermission,
    extensionClientEventPermission,
    extensionText,
    isExtensionSlotName,
    isUint8Array,
    missingPermissionMessage,
    runListener,
    startingData,
    wordsOver,
    type ExtensionWords
} from '@ruimte/contracts/extension-client';
import { extensionCallSignal, type ExtensionProjectCall } from '@ruimte/contracts/extension-project-calls';
import { storedValueProblem } from '@ruimte/contracts/extension-storage';
import type * as PublicClient from '../../../../packages/extension/client';
import type * as PublicTesting from '../../../../packages/extension/testing';
import { isClosedToExtensions } from './file-rules.ts';
import { thrownFailure } from './server-api.ts';
import { givenArgs, runTestCall } from './test-project-calls.ts';
import { agentIn, errorText, NEW_NODE, projectJson, Refused, TestProject, wire, type DefinedNode, type Place, type ProjectState } from './test-project.ts';
import { setComponentLanguage } from './test-react.ts';
import { linkedServerOf } from './test-server.ts';

type Result<Value> = PublicClient.Result<Value>;
type NodeInfo = PublicClient.NodeInfo;
type Json = PublicClient.Json;
type Options = PublicTesting.TestHostOptions;
type Answers = PublicTesting.TestHostAnswers;
type Listener = (payload: never) => void;

export interface Entry {
    id: string;
    kind: 'action' | 'menu' | 'widget';
    title: string;
    icon?: string;
    slots: Record<string, unknown>;
    run?: (context: object) => unknown;
    items?: unknown;
}

const NODE_PLACES = ['node', 'nodes', 'from', 'to'];

function wordsIn(folder: string, language: string): ExtensionWords {
    const read = (name: string) => (projectJson(folder, `locales/${name}.json`) ?? {}) as ExtensionWords;

    return wordsOver(read('en'), read(language));
}

/* A key a component wrote with `useStorage`. */
interface StorageWrite {
    scope: PublicClient.StorageScope;
    projectId: string;
    key: string;
    value: unknown;
}

export class TestHost extends TestProject {
    readonly folder: string;
    readonly answers: Answers;
    protected readonly tellsAgent = true;
    language: string;
    readonly theme: 'light' | 'dark';
    readonly machineId: string;
    // The agent of a chat or terminal open as a view of its own, which has no node to carry it.
    readonly viewAgents = new Map<string, { agent?: Partial<PublicClient.AgentInfo>; subagents?: PublicTesting.TestSubagent[] }>();
    readonly providers: { id: string; name: string }[];
    readonly focused: string[] = [];
    // What asks the decorations of each editor a test opened again, which `refresh` of a decoration runs.
    readonly editors = new Set<() => void>();
    canvasView: PublicClient.CanvasView;
    readonly revealed: string[] = [];
    readonly definitions: { kind: string; definition: PublicTesting.TestDefinition }[] = [];
    readonly entries: Entry[] = [];
    readonly entryOf = new WeakMap<object, Entry>();
    readonly notifications: PublicTesting.TestHost['notifications'] = [];
    readonly toasts: PublicTesting.TestToast[] = [];
    // By the handle `host.busy` gave, so `saveFile` takes no toast of another host.
    readonly toastOf = new WeakMap<object, PublicTesting.TestToast>();
    readonly dialogs: PublicTesting.TestHost['dialogs'] = [];
    readonly opened: PublicTesting.TestHost['opened'] = [];
    readonly panels: PublicTesting.TestHost['panels'] = {};
    readonly copied: PublicTesting.TestHost['copied'] = [];
    readonly clipboard: PublicTesting.TestHost['clipboard'] = [];
    readonly saved: PublicTesting.TestHost['saved'] = [];
    readonly calls: PublicTesting.TestCall[] = [];
    readonly storage: { computer: Record<string, Json>; project: Record<string, Json>; machine: Record<string, Json> };
    readonly settings: Record<string, PublicClient.SettingValue>;
    private readonly fileWatches = new Set<() => void>();
    words: ExtensionWords;
    // What writes a title again once the person picks another language, as Ruimte does for each contribution.
    readonly spoken: (() => void)[] = [];
    readonly serverAnswers = new KeptAnswers<Result<unknown>>(() => this.redraw());
    readonly disposers: (() => void | Promise<void>)[] = [];
    readonly runs: { actionId: string | null; nodeIds: readonly string[] }[] = [];

    // What a write of storage fails with while a test has it fail.
    storageFailure: Error | null = null;
    // The writes of `useStorage` a slow machine did not take yet, in order; null while it takes each at once.
    private untaken: StorageWrite[] | null = null;
    activeViewId: string | null;
    selection: string[];
    // The editors a person has open, the one they were in last at the end.
    private openEditors: { selection: PublicClient.EditorSelection }[] = [];

    // What the `project` scope holds of each project, by its id.
    private readonly projectStorage = new Map<string, Record<string, Json>>();
    // Tells the `server/` this host was handed that a key of the machine changed.
    private readonly toServer: (key: string) => void;
    private readonly listeners = new Map<string, Set<Listener>>();
    private readonly changes = new Set<() => void>();
    private version = 0;

    constructor(options: Options, folder: string) {
        // A window of the machine of the test server it was handed: what either writes, the other reads.
        const server = options.answers?.server === undefined ? undefined : linkedServerOf.get(options.answers.server);

        super(options, folder, { id: 'test-project', name: 'Test', folder: '/test/project', view: 'test-view' }, server?.machine);
        this.folder = folder;
        this.answers = options.answers ?? {};
        this.language = options.language ?? 'en';
        setComponentLanguage(this.language);
        this.theme = options.theme ?? 'dark';
        this.machineId = options.machine?.id ?? 'local';
        this.activeViewId = this.views[0]?.id ?? null;
        this.providers = (options.providers ?? [{ id: 'claude', name: 'Claude' }]).map((provider) => ({ ...provider }));
        // A window of a laptop at 100%, from the canvas's origin, unless the test says otherwise.
        this.canvasView = {
            visible: { x: 0, y: 0, width: 1280, height: 800, ...options.canvas?.visible },
            zoom: options.canvas?.zoom ?? 1,
            gesture: options.canvas?.gesture ?? 'none'
        };

        this.projectStorage.set(this.project?.id ?? '', wire(options.storage?.project ?? {}));

        const ofProject = (): Record<string, Json> => this.valuesIn('project', this.project?.id ?? '');

        this.storage = {
            computer: wire(options.storage?.computer ?? {}),
            // Of the project in front, whichever that is by then.
            get project() {
                return ofProject();
            },
            machine: server === undefined ? wire(options.storage?.machine ?? {}) : Object.assign(server.values, wire(options.storage?.machine ?? {}))
        };
        this.toServer = server === undefined ? () => undefined : (key) => server.changed(key);
        server?.subscribe(() => this.redraw());
        this.settings = { ...options.settings };
        this.words = wordsIn(folder, this.language);

        this.selection = [...(options.selection ?? [])];
    }

    /* What a scope holds, of the project named for `project`. */
    valuesIn(scope: PublicClient.StorageScope, projectId: string): Record<string, Json> {
        if (scope !== 'project') {
            return this.storage[scope];
        }

        const kept = this.projectStorage.get(projectId) ?? {};

        this.projectStorage.set(projectId, kept);

        return kept;
    }

    /* Writes a key as the client and the machine keep one: undefined takes it away, and a value over the limit is refused. */
    keep(scope: PublicClient.StorageScope, projectId: string, key: string, value: unknown): void {
        if (this.storageFailure !== null) {
            const { storageFailure: failed } = this;

            throw failed instanceof Refused ? failed : new Refused('failed', failed.message);
        }

        const values = this.valuesIn(scope, projectId);

        if (value === undefined) {
            delete values[key];
        } else {
            const problem = scope === 'computer' ? null : storedValueProblem(value);

            if (problem !== null) {
                throw new Refused('limit', problem);
            }

            values[key] = wire(value);
        }

        if (scope === 'machine') {
            this.toServer(key);
        }

        this.changed();
    }

    /* What a component draws of a key: the last it wrote, also where the machine did not take that yet. */
    drawnValue(scope: PublicClient.StorageScope, projectId: string, key: string): unknown {
        const last = this.untaken?.findLast((write) => write.scope === scope && write.projectId === projectId && write.key === key);

        if (last !== undefined) {
            return last.value;
        }

        const values = this.valuesIn(scope, projectId);

        return Object.hasOwn(values, key) ? values[key] : undefined;
    }

    /* A write of `useStorage`, which draws at once and says what the machine refused. */
    writeShown(write: StorageWrite): void {
        if (this.untaken !== null && write.scope !== 'computer') {
            this.untaken.push(write);
            this.changed();

            return;
        }

        const { scope, projectId, key, value } = write;

        try {
            this.keep(scope, projectId, key, value);
        } catch (e) {
            if (!(e instanceof Refused)) {
                throw e;
            }

            this.logs.push(`useStorage: storage ${key}: ${e.message}`);
            this.notifications.push({ text: `${this.name} could not save its data`, detail: `storage ${key}: ${e.message}`, tone: 'error' });
        }
    }

    /* The machine takes no write of `useStorage` until the function this answers is called. */
    holdStorage(): () => void {
        const held: StorageWrite[] = [];

        this.untaken = held;

        return () => {
            if (this.untaken !== held) {
                return;
            }

            this.untaken = null;

            for (const write of held) {
                this.writeShown(write);
            }

            this.changed();
        };
    }

    /* The person going to another project, or to the start screen with null. */
    /* A watch of a window ends with the project it was made in, as in Ruimte. */
    override watchFiles(path: string, changed: (paths: string[]) => void): () => void {
        const stop = super.watchFiles(path, changed);

        this.fileWatches.add(stop);

        return () => {
            this.fileWatches.delete(stop);
            stop();
        };
    }

    openProject(given: NonNullable<Options['project']> | null): void {
        const before = this.project;

        if ((given === null && before === null) || (given !== null && (given.id ?? this.defaults.id) === before?.id)) {
            return;
        }

        for (const stop of this.fileWatches) {
            stop();
        }

        this.fileWatches.clear();
        this.swapProject(given);
        this.openEditors = [];
        this.activeViewId = this.views[0]?.id ?? null;
        this.select([]);
        this.changed();

        if (before !== null) {
            this.deliver('project.closed', { project: { id: before.id } });
        }

        if (this.project !== null) {
            this.deliver('project.opened', { project: { ...this.project } });
        }
    }

    protected override viewAgent(id: string): Partial<PublicClient.AgentInfo> | undefined {
        return this.viewAgents.get(id)?.agent;
    }

    override addChatView(title: string, provider: string, hidden = false): { id: string } {
        const view = super.addChatView(title, provider, hidden);

        if (!hidden) {
            this.viewAgents.set(view.id, { agent: { provider, status: 'running' } });
        }

        return view;
    }

    /* A text of the extension as a person reads it, with a key no `locales/` has in the logs once. */
    say(text: PublicClient.Text): string {
        return extensionText(this.words, this.language, text, (key) => {
            const line = `locales: there is no word ${key}`;

            if (!this.logs.includes(line)) {
                this.logs.push(line);
            }
        });
    }

    /* What code of the extension threw, as a person reads it. */
    thrown(e: unknown): { code: PublicClient.ExtensionErrorCode; message: string } {
        const { code, text } = thrownFailure(e);

        return { code, message: this.say(text) };
    }

    /* Hands `write` the text now, and again for each language the person picks. */
    speak(text: () => PublicClient.Text, write: (said: string) => void): void {
        const again = (): void => write(this.say(text()));

        this.spoken.push(again);
        again();
    }

    setLanguage(language: string): void {
        this.language = language;
        setComponentLanguage(language);
        this.words = wordsIn(this.folder, language);

        for (const again of this.spoken) {
            again();
        }

        this.changed();
    }

    subscribe(listener: () => void): () => void {
        this.changes.add(listener);

        return () => {
            this.changes.delete(listener);
        };
    }

    snapshot(): number {
        return this.version;
    }

    protected override redraw(): void {
        this.version += 1;

        for (const listener of [...this.changes]) {
            listener();
        }
    }

    /* A listener by itself, as the client runs it: one that throws or refuses is a line in `logs`, and the next still hears. */
    runHeard(what: string, listener: () => unknown): void {
        runListener(listener, (e) => this.logs.push(`${what}: ${errorText(e)}`));
    }

    listen(name: string, listener: Listener): () => void {
        const group = this.listeners.get(name) ?? new Set();

        group.add(listener);
        this.listeners.set(name, group);

        return () => {
            group.delete(listener);
        };
    }

    /* A window hears only of the project in front. */
    protected override hear(state: ProjectState, name: string, payload: object): void {
        if (state === this.state) {
            this.deliver(name, payload);
        }
    }

    override heardFromServer(name: string, payload: unknown): void {
        this.deliver(`server:${name}`, payload);
    }

    deliver(name: string, payload: unknown): void {
        if (name === 'terminal.exited') {
            this.terminalEnded((payload as PublicClient.ClientEvents['terminal.exited']).terminal.id);
        }

        for (const listener of [...(this.listeners.get(name) ?? [])]) {
            (listener as (event: unknown) => void)(payload);
        }
    }

    record(kind: string, definition: object): void {
        this.definitions.push({ kind, definition: definition as PublicTesting.TestDefinition });
    }

    addEntry(definition: object, entry: Entry): void {
        const at = this.entries.findIndex((each) => each.id === entry.id);

        if (at >= 0) {
            this.entries.splice(at, 1);
        }

        this.entries.push(entry);
        this.entryOf.set(definition, entry);
    }

    defined(kind: string, id: string): PublicTesting.TestDefinition {
        const ofKind = this.definitions.filter((each) => each.kind === kind);
        const found = ofKind.find((each) => (each.definition as { id?: string }).id === id);

        if (found === undefined) {
            const ids = ofKind.map((each) => (each.definition as { id?: string }).id);

            throw new Error(`No ${kind} ${id}. ${ids.length === 0 ? `The extension defined no ${kind}` : `There is ${ids.join(', ')}`}`);
        }

        return found.definition;
    }

    hookPermission(hook: 'useAgents' | 'useAgent' | 'useSubagents' | 'useUsageLimits' | 'useChat' | 'useEditorSelection' | 'Chat' | 'FileDocument'): void {
        const permission = extensionCallPermission(hook);

        if (permission !== null && !this.permissions.has(permission)) {
            throw new Error(missingPermissionMessage(this.name, permission));
        }
    }

    /* As the client host follows an event: one without its permission hears nothing, and the reason goes to `logs`. */
    follow(what: 'useEvent' | 'onEvent', event: string, listener: Listener): () => void {
        const permission = extensionClientEventPermission(event);

        if (permission !== null && !this.permissions.has(permission)) {
            this.logs.push(`${what} ${event}: ${missingPermissionMessage(this.name, permission)}`);

            return () => undefined;
        }

        const heard = (payload: unknown): void => this.runHeard(`${what} ${event}`, () => (listener as (event: unknown) => unknown)(payload));
        const stop = this.listen(event, heard);

        // As in Ruimte, a project open already comes first, once whoever follows it is done with what it was at.
        if (event === 'project.opened' && this.project !== null) {
            const project = { ...this.project };
            let following = true;

            queueMicrotask(() => {
                if (following && this.project?.id === project.id) {
                    heard({ project });
                }
            });

            return () => {
                following = false;
                stop();
            };
        }

        return stop;
    }

    /* Refuses once the person went elsewhere, which ends a call of `inProject`. */
    assertInFront(projectId: string): void {
        if (this.project?.id !== projectId) {
            throw new Refused('unavailable', 'That project is no longer in front');
        }
    }

    private refusalOf(what: string, args: unknown[], e: unknown): Result<never> {
        if (e instanceof TypeError) {
            throw e;
        }

        return this.failure(what, args, e);
    }

    /* A call that failed on the machine's side, recorded and logged: any throw there, a TypeError too, is a Result. */
    failure(what: string, args: unknown[], e: unknown): Result<never> {
        const error = e instanceof Refused ? { code: e.code, message: e.message } : { code: 'failed' as const, message: errorText(e) };

        this.logs.push(`${what}: ${error.code}: ${error.message}`);
        this.calls.push({ method: what, args, result: { ok: false, error } });

        return { ok: false, error };
    }

    attempt<Value>(what: string, args: unknown[], run: () => Value): Result<Value> {
        try {
            this.permitCall(what);

            const value = run();

            this.calls.push({ method: what, args, result: { ok: true, value } });

            return { ok: true, value };
        } catch (e) {
            return this.refusalOf(what, args, e);
        }
    }

    async settle<Value>(what: string, args: unknown[], run: () => Value | Promise<Value>): Promise<Result<Value>> {
        try {
            this.permitCall(what);

            const value = await run();

            this.calls.push({ method: what, args, result: { ok: true, value } });

            return { ok: true, value };
        } catch (e) {
            return this.refusalOf(what, args, e);
        }
    }

    override canvasInFrontOrNull(): string | null {
        const view = this.views.find((each) => each.id === this.activeViewId);

        return view?.kind === 'canvas' ? view.id : null;
    }

    /* The title, the size and the data its `defineNode` starts with. A type the extension never defined is its own mistake, as a wrong argument is. */
    override definedNode(type: string): DefinedNode {
        const node = this.definitions.find((each) => each.kind === 'node' && each.definition.id === type);

        if (node === undefined) {
            throw new TypeError(`${this.name} has no node ${type}`);
        }

        const { title, size, initialData, dataVersion } = node.definition as {
            title?: PublicClient.Text;
            size?: DefinedNode['size'];
            initialData?: unknown;
            dataVersion?: number;
        };

        return { title: this.say(title ?? type), size: size ?? NEW_NODE, data: () => startingData(initialData), dataVersion };
    }

    /* The canvas in front unless the call names a place, so with none in front a view of its own. */
    override agentPlace(place: PublicClient.NodePlace): Place | null {
        return super.agentPlace(place) ?? (this.canvasInFrontOrNull() === null ? null : this.placeOf());
    }

    override confirms(title: string, body: string): boolean {
        const { confirm = true } = this.answers;

        return this.ask('confirm', title, typeof confirm === 'function' ? confirm({ title, body }) : confirm, body);
    }

    /* Opened as it is made, as a person's new canvas is, so a node made next lands on it. */
    override madeView(id: string): void {
        this.openView(id);
    }

    protected override made(id: string): void {
        if (this.nodes.get(id)?.viewId === this.activeViewId) {
            this.select([id]);
        }
    }

    /* A call of `ProjectApi`, with what it answered. */
    call(what: ExtensionProjectCall, given: readonly unknown[], assertHeld: () => void): Promise<Result<unknown>> {
        const { args: named, signal } = extensionCallSignal(given);
        // What the extension changes in its array after the call is not what was written.
        const args = givenArgs(named).map((value) => (isUint8Array(value) && value.byteLength <= EXTENSION_FILE_MAX_BYTES ? value.slice() : value));

        return this.settle(what, args, () => {
            assertHeld();

            return runTestCall(this, what, args, signal);
        });
    }

    /*
     * What the client host does before a node draws: data an older `dataVersion` stored moves up through the definition's
     * `migrate`, and is saved with the version it is now. A node from before any version counts as 1.
     */
    migrateNode(definition: object, nodeId: string): void {
        const { dataVersion, migrate } = definition as { dataVersion?: unknown; migrate?: unknown };
        const node = this.nodes.get(nodeId);

        if (node === undefined || typeof dataVersion !== 'number' || typeof migrate !== 'function') {
            return;
        }

        const from = node.dataVersion ?? 1;

        if (from < dataVersion) {
            this.changeNode(nodeId, { data: wire((migrate as (stored: unknown, from: number) => unknown)(node.data, from)), dataVersion });
        }
    }

    /* Which of these nodes and texts stand on the canvas in front, once each. */
    inFront(ids: readonly string[]): string[] {
        const viewId = this.canvasInFront();

        return [...new Set(ids)].filter((id) => (this.nodes.get(id) ?? this.texts.get(id))?.viewId === viewId);
    }

    /* Removes these nodes and texts of the canvas in front, as a person deleting them there, which leaves nothing selected. */
    remove(gone: readonly string[]): void {
        for (const id of gone) {
            this.texts.delete(id);
        }

        this.takeOut(gone);
        this.select([]);
    }

    /* As it goes, the one under it shows, else the last one, where it was in front. */
    protected override viewGone(state: ProjectState, id: string, at: number): void {
        if (state !== this.state || this.activeViewId !== id) {
            return;
        }

        const opens = (view: { kind: string }): boolean => view.kind !== 'separator' && view.kind !== 'subheader';
        const next = this.views.slice(at).find(opens) ?? this.views.filter(opens).at(-1);

        this.activeViewId = null;

        if (next !== undefined) {
            this.openView(next.id);
        }
    }

    select(ids: readonly string[]): void {
        if (ids.length === this.selection.length && ids.every((id, index) => id === this.selection[index])) {
            return;
        }

        this.selection = [...ids];
        this.changed();
        this.deliver('selection.changed', { nodes: this.selection.map((id) => this.info(id)) });
    }

    openView(id: string): void {
        // The view in front already: nothing changes, so nothing is told.
        if (id === this.activeViewId) {
            return;
        }

        this.activeViewId = id;
        this.changed();
        this.deliver('view.opened', { view: { id } });
        // A canvas that leaves the screen forgets what was selected on it.
        this.select([]);
    }

    /* The agent of a node on this canvas, or of a chat or terminal open as a view of its own. */
    agentOf(id: string, canvas: string): PublicClient.AgentInfo | null {
        const node = this.nodes.get(id);

        if (node !== undefined) {
            return node.viewId === canvas ? (this.nodeAgent(id) ?? null) : null;
        }

        const view = this.views.find((each) => each.id === id);

        return view === undefined ? null : (agentIn(view.kind, this.viewAgents.get(id)?.agent) ?? null);
    }

    subagentsOf(id: string, canvas: string): PublicClient.SubagentInfo[] {
        const node = this.nodes.get(id);
        const kind = node?.kind ?? this.views.find((each) => each.id === id)?.kind;
        const subagents = node === undefined ? this.viewAgents.get(id)?.subagents : node.viewId === canvas ? node.subagents : undefined;

        if (kind !== 'chat' && kind !== 'design') {
            return [];
        }

        return (subagents ?? []).map((each) => ({ status: each.status ?? 'running', node: each.node === undefined ? null : { id: each.node } }));
    }

    setAgent(id: string, agent: (Partial<PublicClient.AgentInfo> & { subagents?: PublicTesting.TestSubagent[] }) | null): void {
        const { subagents, ...info } = agent ?? {};
        const next = agent === null ? {} : { agent: info, ...(subagents === undefined ? {} : { subagents }) };
        const node = this.nodes.get(id);

        if (node !== undefined) {
            const { agent: _agent, subagents: _subagents, ...rest } = node;

            this.nodes.set(id, { ...rest, ...next });
        } else if (this.views.some((each) => each.id === id)) {
            this.viewAgents.set(id, next);
        } else {
            throw new Error(`No node or view ${id}`);
        }

        const chat = this.chats.get(id);

        // `chats.list` and `chats.inspect` say what the node says.
        if (chat !== undefined && info.status !== undefined) {
            this.chats.set(id, { ...chat, status: info.status });
        }

        this.changed();
    }

    nodesInFront(): NodeInfo[] {
        return [...this.nodes.values()].filter((node) => node.viewId === this.activeViewId).map((node) => this.info(node.id));
    }

    baseContext(): PublicClient.BaseContext {
        const view = this.views.find((each) => each.id === this.activeViewId);

        return {
            project: { id: this.project?.id ?? '', name: this.project?.name ?? '', folder: this.project?.folder ?? null },
            view: view === undefined ? null : { ...view },
            machine: { id: this.machineId },
            theme: this.theme
        };
    }

    /* The person going into an editor of a file, whose selection an extension reads from then on when it could read the file. */
    enterEditor(path: string): { select(selection: PublicTesting.TestSelection): void; close(): void } {
        const key = this.keyOf(path);
        const readable = !isClosedToExtensions(key);
        const entry = { selection: { path: key, line: 1, column: 1, endLine: 1, endColumn: 1, text: '' } };
        const enter = (): void => {
            if (readable) {
                this.openEditors = [...this.openEditors.filter((each) => each !== entry), entry];
                this.changed();
            }
        };

        enter();

        return {
            select: ({ line, column = 1, endLine = line, endColumn = column, text = '' }) => {
                const next = { path: key, line, column, endLine, endColumn, text };

                // The same object while the selection is the same, so nothing draws again for it.
                if (JSON.stringify(next) !== JSON.stringify(entry.selection)) {
                    entry.selection = next;
                }

                enter();
            },
            close: () => {
                this.openEditors = this.openEditors.filter((each) => each !== entry);
                this.changed();
            }
        };
    }

    /* The editor the person was in last, as long as it is open. */
    selectionInFront(): PublicClient.EditorSelection | null {
        return this.openEditors.at(-1)?.selection ?? null;
    }

    /* What a slot tells at this place. The client host reads a node it was handed again, so a ref becomes the node as it is now. */
    context(place: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
        if (!isExtensionSlotName(place)) {
            throw new TypeError(`${place} is no slot. The slots are ${EXTENSION_SLOT_NAMES.join(', ')}`);
        }

        const current = (value: unknown): unknown => {
            if (Array.isArray(value)) {
                return value.map(current);
            }

            if (typeof value === 'string') {
                return this.info(value);
            }

            return typeof value === 'object' && value !== null && typeof (value as { id?: unknown }).id === 'string'
                ? this.info((value as { id: string }).id)
                : value;
        };
        const told = Object.fromEntries(Object.entries(extra).map(([key, value]) => [key, NODE_PLACES.includes(key) ? current(value) : value]));
        const selected = (): NodeInfo[] => this.selection.map((id) => this.info(id));
        const defaults: Record<string, unknown> = {};

        if (place === 'selectionBar' || place === 'commandPalette') {
            defaults.nodes = selected();
        }

        if (place === 'canvasMenu') {
            defaults.at = { x: 0, y: 0 };
        }

        // Right on a node in the selection means the selection, as for delete.
        if (place === 'nodeMenu' && told.node !== undefined && told.nodes === undefined) {
            const { id } = told.node as NodeInfo;

            defaults.nodes = this.selection.includes(id) ? selected() : [told.node];
        }

        if (place === 'editorToolbar' || place === 'editorMenu') {
            const file = told.file as PublicClient.FileInfo | undefined;

            defaults.selection =
                this.openEditors.findLast(({ selection }) => file !== undefined && file.path !== null && selection.path === file.path)?.selection ?? null;

            if (!this.permissions.has('editor.read')) {
                delete defaults.selection;
                delete told.selection;
            }
        }

        return { ...this.baseContext(), ...defaults, ...told };
    }

    /* How an entry shows at a place, or null where it does not: a throw in its slot costs only itself. */
    shown(entry: Entry, place: string, context: object): PublicTesting.TestSlotShown | null {
        const slot = entry.slots[place];

        if (slot === undefined) {
            return null;
        }

        try {
            const answer = slot === true ? true : (slot as (context: object) => PublicClient.SlotAnswer)(context);

            if (answer === false) {
                return null;
            }

            const details = answer === true ? {} : answer;

            return {
                title: details.title === undefined ? entry.title : this.say(details.title),
                icon: details.icon ?? entry.icon ?? null,
                disabled: typeof details.disabled === 'object' ? this.say(details.disabled) : (details.disabled ?? false),
                badge: details.badge === undefined ? null : this.say(details.badge),
                order: details.order ?? 0
            };
        } catch (e) {
            this.logs.push(`${entry.id}: ${errorText(e)}`);

            return null;
        }
    }

    entry(definition: object): Entry {
        const entry = this.entryOf.get(definition);

        if (entry === undefined) {
            throw new TypeError('This is no action, menu, widget or node the extension defined. Take one from host.action(id) and its kind');
        }

        return entry;
    }

    /* An action is someone else's code and often slow, so a failure reaches a person, as in Ruimte. */
    async runEntry(entry: Entry, title: string, context: Record<string, unknown>, slot: string): Promise<Result<void>> {
        const nodeIds = ((context.nodes as { id: string }[] | undefined) ?? (context.node === undefined ? [] : [context.node as { id: string }])).map(
            (node) => node.id
        );
        const run = entry.run;
        const busy = this.runs.some(
            (each) => each.actionId === entry.id && (nodeIds.length === 0 || each.nodeIds.length === 0 || each.nodeIds.some((id) => nodeIds.includes(id)))
        );

        if (run === undefined || busy) {
            return { ok: false, error: { code: 'refused', message: `${title} is running on these nodes already` } };
        }

        const tracked = { actionId: entry.id, nodeIds };

        this.runs.push(tracked);
        this.changed();

        try {
            await run({ ...context, slot, signal: new AbortController().signal });

            return { ok: true, value: undefined };
        } catch (e) {
            // A person stopping it is no failure of the action, as in Ruimte.
            if (e instanceof DOMException && e.name === 'AbortError') {
                return { ok: true, value: undefined };
            }

            const error = this.thrown(e);

            this.notifications.push({ text: title, detail: error.message, tone: 'error' });
            this.logs.push(`${entry.id.slice(this.id.length + 1)}: ${error.message}`);

            return { ok: false, error };
        } finally {
            this.runs.splice(this.runs.indexOf(tracked), 1);
            this.changed();
        }
    }

    slot(definition: object, place: string, extra?: Record<string, unknown>): PublicTesting.TestSlotShown | null {
        const context = this.context(place, extra);

        return this.shown(this.entry(definition), place, context);
    }

    async run(definition: object, place: string, extra?: Record<string, unknown>): Promise<Result<void>> {
        const context = this.context(place, extra);
        const entry = this.entry(definition);

        if (entry.kind !== 'action') {
            throw new TypeError(`${entry.title} is no action`);
        }

        const shown = this.shown(entry, place, context);

        if (shown === null) {
            return { ok: false, error: { code: 'refused', message: `${entry.title} does not show in ${place} here` } };
        }

        if (shown.disabled !== false) {
            return {
                ok: false,
                error: { code: 'refused', message: typeof shown.disabled === 'string' ? shown.disabled : `${shown.title} is disabled in ${place} here` }
            };
        }

        return this.runEntry(entry, shown.title, context, place);
    }

    menuItems(menu: object, place: string, extra?: Record<string, unknown>): Result<PublicTesting.TestMenuItem[]> {
        const context = this.context(place, extra);
        const entry = this.entry(menu);

        if (entry.kind !== 'menu') {
            throw new TypeError(`${entry.title} is no menu`);
        }

        if (this.shown(entry, place, context) === null) {
            return { ok: false, error: { code: 'refused', message: `${entry.title} does not show in ${place} here` } };
        }

        try {
            const items = typeof entry.items === 'function' ? (entry.items as (context: object) => unknown[])(context) : ((entry.items as unknown[]) ?? []);

            return { ok: true, value: this.rows(items, context, place) };
        } catch (e) {
            const error = this.thrown(e);

            this.logs.push(`${entry.id.slice(this.id.length + 1)}: ${error.message}`);

            return { ok: false, error };
        }
    }

    /* An item that names an action which is gone is left out, as in Ruimte. */
    private rows(items: readonly unknown[], context: Record<string, unknown>, place: string): PublicTesting.TestMenuItem[] {
        return items.flatMap((item): PublicTesting.TestMenuItem[] => {
            if (item === 'separator') {
                return ['separator'];
            }

            if (typeof item === 'object' && item !== null && 'actionId' in item) {
                const action = this.entries.find((each) => each.id === (item as { actionId: string }).actionId);

                return action === undefined ? [] : [{ title: action.title, run: () => this.runEntry(action, action.title, context, place) }];
            }

            const row = item as { title: PublicClient.Text; run?: () => void; checked?: boolean; items?: unknown[] };

            if (row.items !== undefined) {
                return [{ title: this.say(row.title), items: this.rows(row.items, context, place) }];
            }

            return [
                {
                    title: this.say(row.title),
                    ...(row.checked === undefined ? {} : { checked: row.checked }),
                    run: async () => {
                        try {
                            row.run?.();

                            return { ok: true, value: undefined };
                        } catch (e) {
                            return { ok: false, error: this.thrown(e) };
                        }
                    }
                }
            ];
        });
    }

    ask<Value>(kind: PublicTesting.TestHost['dialogs'][number]['kind'], title: string, answer: Value, body?: string): Value {
        this.dialogs.push({ kind, title, ...(body === undefined ? {} : { body }), answer });

        return answer;
    }
}
