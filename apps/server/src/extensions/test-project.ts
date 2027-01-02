/*
 * The project a test runs against, in memory: its views, nodes, lines, chats, terminals and files. `createTestHost` and
 * `createTestServer` both stand on it, so a call of `ProjectApi` answers alike on either (`test-project-calls.ts`).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DrawingElement } from '@adecore/drawing/protocol';
import {
    EXTENSION_FIND_DEFAULT_LIMIT,
    EXTENSION_SEARCH_MAX_LIMIT,
    extensionCallPermission,
    extensionProjectPath,
    FS_LIST_MAX_ENTRIES,
    missingPermissionMessage,
    refDifferences
} from '@ruimte/contracts/extension-client';
import { extensionValueFromJson, extensionValueToJson } from '@ruimte/contracts/extension-project-calls';
import { allowsProposed, extensionRunRefusal } from '@ruimte/contracts/extension-providers';
import { nodeDataVersion } from '@ruimte/contracts/extension-storage';
import { CANVAS_GRID, DEFAULT_TITLES, groupFrame, MAX_CANVAS_NODES, MAX_PROJECT_VIEWS, NODE_SIZE } from '@ruimte/contracts/node-defaults';
import type * as PublicClient from '../../../../packages/extension/client';
import type * as PublicTesting from '../../../../packages/extension/testing';
import { findsFile, heldStateRefusal, isClosedToExtensions } from './file-rules.ts';
import { permissionsOf } from './policy.ts';

type ErrorCode = PublicClient.ExtensionErrorCode;
type NodeInfo = PublicClient.NodeInfo;
type Options = Pick<PublicTesting.TestHostOptions, 'manifest' | 'provenance' | 'project' | 'files'>;

/* Ends a call with a Result of this code, as a refusal of the host or the machine does. */
export class Refused extends Error {
    readonly code: ErrorCode;

    constructor(code: ErrorCode, message: string) {
        super(message);
        this.code = code;
    }
}

export interface HostNode {
    id: string;
    kind: string;
    title: string;
    text: string;
    color: PublicClient.NodeColor | null;
    bounds: { x: number; y: number; width: number; height: number };
    viewId: string;
    groupId: string | null;
    hidden: boolean;
    agent?: Partial<PublicClient.AgentInfo>;
    subagents?: PublicTesting.TestSubagent[];
    path?: string;
    url?: string;
    extension?: { id: string; type: string };
    data?: unknown;
    dataVersion?: number;
}

export type HostText = Omit<PublicClient.CanvasText, 'view'> & { viewId: string };

const NOTE = { width: 320, height: 200 };
// A node of the extension's own without a `size`, as the client host makes it.
export const NEW_NODE = { width: 420, height: 300 };
const BESIDE_GAP = 240;
// The kinds a line runs both ways between, as `isAgentKind` of the client's canvas reads them.
const AGENT_KINDS = new Set(['terminal', 'chat', 'design']);

type Bounds = HostNode['bounds'];

function snapped(value: number): number {
    return Math.round(value / CANVAS_GRID) * CANVAS_GRID;
}

/* The size a new node of a built-in kind takes, as a person's click makes it. */
export function sizeOfKind(kind: string): { width: number; height: number } {
    const size = (NODE_SIZE as Partial<Record<string, { w: number; h: number }>>)[kind];

    return size === undefined ? NEW_NODE : { width: size.w, height: size.h };
}

/* A chat the machine runs, on a canvas or in a view of its own, which `chats.read` and `useChat` find either way. */
export interface HostChat {
    id: string;
    title: string;
    text: string;
    provider: string;
    status: PublicClient.AgentStatus;
    /* Set for one `agents.start` started, the only kind `chats.stop` stops. */
    started?: boolean;
}

/*
 * The agent in a node or view of this kind, as the client host reads it: a chat or a design always has one, a terminal only
 * once a test says its CLI runs there, since a shell running anything else is no agent.
 */
export function agentIn(kind: string, agent: Partial<PublicClient.AgentInfo> | undefined): PublicClient.AgentInfo | undefined {
    if (kind !== 'chat' && kind !== 'design' && (kind !== 'terminal' || agent === undefined)) {
        return undefined;
    }

    const activity = agent?.status === 'running' ? 'turn' : null;

    // As in the client, no CLI is known until a test says which one reported.
    return { provider: null, account: null, status: 'idle', activity, snoozed: false, cwd: null, branch: null, worktree: null, ...agent };
}

/* As it crosses to the machine and back, bytes included, so a value JSON cannot carry fails here and not only in Ruimte. */
export function wire<Value>(value: unknown): Value {
    return value === undefined ? (undefined as Value) : (extensionValueFromJson(JSON.parse(JSON.stringify(extensionValueToJson(value)))) as Value);
}

export type TestManifest = NonNullable<Options['manifest']> & { api?: number | string };

export function errorText(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
}

/* A JSON file of the author's project, or null when there is none. A broken one fails the test by its name. */
export function projectJson(folder: string, path: string): unknown {
    const file = join(folder, path);

    if (!existsSync(file)) {
        return null;
    }

    try {
        return JSON.parse(readFileSync(file, 'utf8'));
    } catch (e) {
        throw new Error(`${path} could not be read: ${errorText(e)}`);
    }
}

/* The text of `files.search` as a pattern, near enough to how the machine reads it for a test. */
function searchPattern(text: string, { regex, caseSensitive, wholeWord }: Pick<PublicClient.SearchFiles, 'regex' | 'caseSensitive' | 'wholeWord'>): RegExp {
    const source = regex === true ? text.trim() : text.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    try {
        return new RegExp(wholeWord === true ? `\\b(?:${source})\\b` : source, caseSensitive === true ? '' : 'i');
    } catch {
        throw new Refused('refused', 'That is not a valid search pattern');
    }
}

/* Gives an array the items of another, for one a test holds itself. */
export function refill<Item>(array: Item[], items: readonly Item[]): void {
    array.splice(0, array.length, ...items);
}

/* A drawing as the machine keeps it, with the rev each element last changed or went at, which an edit is held against. */
export interface TestDrawing {
    rev: number;
    elements: DrawingElement[];
    changedAt: Map<string, number>;
}

/* Where a new node goes: its canvas, and the point it is centered on. */
export interface Place {
    viewId: string;
    at: { x: number; y: number };
}

export interface DefinedNode {
    title: string;
    size: { width: number; height: number };
    /* Made for each new node that brings none of its own. */
    data(): unknown;
    dataVersion?: number | undefined;
}

/* What a project of a test holds, or a window with no project in front, whose `project` is null. */
export class ProjectState {
    readonly project: { id: string; name: string; folder: string | null } | null;
    // The files by their path in the project folder, or null for a test that gave none, where only its answers have any.
    files: Record<string, string | Uint8Array> | null;
    // What this project answers before the answers of the test as a whole.
    readonly answers: PublicTesting.TestProjectAnswers = {};
    readonly views: PublicClient.ViewInfo[] = [];
    readonly nodes = new Map<string, HostNode>();
    readonly chats = new Map<string, HostChat>();
    // The turns of the messages `chats.send` sent, the only ones `chats.unqueue` takes back.
    readonly sentTurns: { id: string }[] = [];
    readonly edges: { from: string; to: string }[] = [];
    // The loose texts of the canvases, by their id.
    readonly texts = new Map<string, HostText>();
    // What the drawings and diagrams hold, by the id of their view; one nobody wrote is not here.
    readonly drawings = new Map<string, TestDrawing>();
    readonly diagrams = new Map<string, PublicClient.Diagram>();
    readonly createdIds: string[] = [];
    readonly notes: string[] = [];
    readonly terminals: PublicTesting.TestTerminal[] = [];
    readonly problems: { source: string; files: PublicTesting.TestServerProject['problems'][number]['files'] }[] = [];
    // The worktrees `worktrees.create` and `agents.start` made, beside those a test answers `worktrees.list` with.
    readonly worktrees: PublicClient.WorktreeInfo[] = [];
    readonly watches = new Set<{ key: string; changed(paths: string[]): void }>();
    // The folders a call made, which `files` cannot hold while nothing is in them.
    readonly madeFolders = new Set<string>();
    readonly fileVersions = new Map<string, number>();
    nextId = 1;
    // Whether a change is under way that tells of its nodes when it is done.
    tellingNodes = false;
    // What waits until that change told them.
    readonly toldNodes: (() => void)[] = [];

    constructor(project: ProjectState['project'], files: ProjectState['files'] = null) {
        this.project = project;
        this.files = files;
    }
}

/*
 * The projects of one machine by their id, and each side of the extension that stands on them. A test host has a machine of
 * its own, or the one of the test server it was handed, so what either does in a project the other finds there.
 */
export class TestMachineProjects {
    readonly projects = new Map<string, ProjectState>();
    readonly sides = new Set<TestProject>();
}

/* A node as `canvas.ownNodes` answers it: none for one that is not the extension's. */
export function ownNode(node: HostNode): PublicClient.ExtensionNode[] {
    return node.extension === undefined
        ? []
        : [
              {
                  id: node.id,
                  type: node.extension.type,
                  title: node.title,
                  data: wire<PublicClient.Json>(node.data ?? null),
                  dataVersion: node.dataVersion ?? 1,
                  version: nodeDataVersion(node.data),
                  view: { id: node.viewId }
              }
          ];
}

export abstract class TestProject {
    readonly id: string;
    readonly name: string;
    readonly manifest: TestManifest & { id: string };
    readonly permissions: ReadonlySet<string>;
    readonly proposedAllowed: boolean;
    // Why Ruimte would not run this extension at all, such as a proposed part in one a person installed.
    readonly notLoaded: string | null;
    readonly logs: string[] = [];
    abstract readonly answers: object;
    readonly machine: TestMachineProjects;
    // The side as a test made it, also where this is that side in another project.
    readonly side: TestProject = this;
    // The project this side is in: another once the person goes to one, and on the machine the one a call names (`on`).
    state: ProjectState;
    protected readonly defaults: { id: string; name: string; folder: string; view: string };

    constructor(
        options: Options,
        folder: string,
        defaults: { id: string; name: string; folder: string; view: string },
        machine: TestMachineProjects = new TestMachineProjects()
    ) {
        const manifest: TestManifest = { ...(projectJson(folder, 'manifest.json') as TestManifest | null), ...options.manifest };
        // An author's own run is a dev link, where a proposed part works; a test names `installed` to see what a person gets.
        const provenance = options.provenance ?? 'dev-link';

        this.id = manifest.id ?? 'test.extension';
        this.name = manifest.name ?? this.id;
        this.manifest = { ...manifest, id: this.id };
        this.permissions = permissionsOf(manifest);
        this.proposedAllowed = allowsProposed(provenance);
        this.notLoaded = extensionRunRefusal(this.manifest, provenance);
        this.defaults = defaults;
        this.machine = machine;
        this.state = new ProjectState(null, options.files === undefined ? null : { ...options.files });
        machine.sides.add(this);

        if (options.project !== null) {
            const files = options.files === undefined ? options.project?.files : { ...options.files, ...options.project?.files };

            this.state = this.seedProject({ ...options.project, ...(files === undefined ? {} : { files }) });
        }
    }

    get project(): ProjectState['project'] {
        return this.state.project;
    }

    get files(): ProjectState['files'] {
        return this.state.files;
    }

    get views(): ProjectState['views'] {
        return this.state.views;
    }

    get nodes(): ProjectState['nodes'] {
        return this.state.nodes;
    }

    get chats(): ProjectState['chats'] {
        return this.state.chats;
    }

    get sentTurns(): ProjectState['sentTurns'] {
        return this.state.sentTurns;
    }

    get edges(): ProjectState['edges'] {
        return this.state.edges;
    }

    get texts(): ProjectState['texts'] {
        return this.state.texts;
    }

    get drawings(): ProjectState['drawings'] {
        return this.state.drawings;
    }

    get diagrams(): ProjectState['diagrams'] {
        return this.state.diagrams;
    }

    get createdIds(): ProjectState['createdIds'] {
        return this.state.createdIds;
    }

    get notes(): ProjectState['notes'] {
        return this.state.notes;
    }

    get terminals(): ProjectState['terminals'] {
        return this.state.terminals;
    }

    get problems(): ProjectState['problems'] {
        return this.state.problems;
    }

    get worktrees(): ProjectState['worktrees'] {
        return this.state.worktrees;
    }

    /* This side in another project of its machine, which shares everything with it but the project. */
    on(state: ProjectState): this {
        return state === this.state ? this : (Object.create(this, { state: { value: state } }) as this);
    }

    /* What a test scripted for a call: for this project first, then for this side, then for the other side of the same machine. */
    answerTo(call: string): unknown {
        const others = [...this.machine.sides].filter((side) => side !== this.side);
        const answers = [this.state.answers, this.answers, ...others.map((side) => side.answers)] as Record<string, unknown>[];

        return answers.find((each) => each[call] !== undefined)?.[call];
    }

    /*
     * The project a test names, made if the machine has none of that id. One it has gains the views, nodes, files and answers
     * named here, so a test host adds to the project of the test server it was handed.
     */
    protected seedProject(given: PublicTesting.TestProjectOptions = {}): ProjectState {
        const id = given.id ?? this.machine.projects.keys().next().value ?? this.defaults.id;
        const known = this.machine.projects.get(id);

        for (const part of ['name', 'folder'] as const) {
            if (known !== undefined && given[part] !== undefined && given[part] !== known.project?.[part]) {
                throw new Error(`The ${part} of ${id} is ${known.project?.[part]} on the test server, so leave it out here`);
            }
        }

        const { name = this.defaults.name, folder = this.defaults.folder } = given;
        const state = known ?? new ProjectState({ id, name, folder });
        const views: NonNullable<typeof given.views> = given.views ?? (known === undefined ? [{ id: this.defaults.view, name: 'Canvas' }] : []);

        this.machine.projects.set(id, state);
        Object.assign(state.answers, given.answers);

        if (given.files !== undefined) {
            state.files = Object.assign(state.files ?? {}, given.files);
        }

        for (const view of views) {
            if (!state.views.some((each) => each.id === view.id)) {
                state.views.push({ id: view.id, kind: view.kind ?? 'canvas', name: view.name ?? '', icon: view.icon ?? null });
            }
        }

        this.on(state).seed(given.nodes ?? [], given.views?.[0]?.id);

        return state;
    }

    private seed(nodes: readonly PublicTesting.TestNode[], view?: string): void {
        for (const given of nodes) {
            this.seedNode(view === undefined ? given : { view, ...given });
        }

        // Once every node is there, so a line to one seeded later is drawn too.
        for (const given of nodes) {
            for (const to of given.linkedTo ?? []) {
                this.addEdge(given.id, to);
            }
        }
    }

    /* Puts another project in the place of this one, as it was left if the machine has it already. */
    protected swapProject(given: PublicTesting.TestProjectOptions | null): void {
        if (given === null) {
            this.state = new ProjectState(null, this.files === null ? null : {});

            return;
        }

        const known = this.machine.projects.get(given.id ?? this.defaults.id);

        if (known !== undefined) {
            this.state = known;

            return;
        }

        // A test that gives its project files gives the next one files too, even if none are in it yet.
        this.state = this.seedProject({ ...given, id: given.id ?? this.defaults.id, ...(this.files === null ? {} : { files: { ...given.files } }) });

        for (const side of this.machine.sides) {
            side.projectAdded(this.state);
        }
    }

    /* A project the machine did not have before. */
    protected projectAdded(_state: ProjectState): void {}

    protected seedNode(node: PublicTesting.TestNode): void {
        this.nodes.set(node.id, {
            id: node.id,
            kind: node.extension === undefined ? (node.kind ?? 'note') : 'extension',
            title: node.title ?? '',
            text: node.text ?? '',
            color: node.color ?? null,
            bounds: node.bounds ?? { ...NOTE, x: 0, y: 0 },
            viewId: node.view ?? this.views[0]?.id ?? '',
            groupId: null,
            hidden: node.hidden === true,
            ...(node.agent === undefined ? {} : { agent: node.agent }),
            ...(node.subagents === undefined ? {} : { subagents: node.subagents }),
            ...(node.path === undefined ? {} : { path: node.path }),
            ...(node.url === undefined ? {} : { url: node.url }),
            ...(node.extension === undefined
                ? {}
                : { extension: { id: this.id, type: node.extension.type }, data: wire(node.extension.data === undefined ? {} : node.extension.data) }),
            ...(node.extension?.dataVersion === undefined ? {} : { dataVersion: node.extension.dataVersion })
        });

        if (node.kind === 'chat') {
            this.chats.set(node.id, {
                id: node.id,
                title: node.title ?? '',
                text: node.text ?? '',
                provider: node.agent?.provider ?? 'claude',
                status: node.agent?.status ?? 'idle'
            });
        }
    }

    /* Something of the project is another than it was, for what draws it, on whichever side. */
    changed(): void {
        for (const side of this.machine.sides) {
            side.redraw();
        }
    }

    protected redraw(): void {}

    /* An event of `ProjectEvents` in this project, to whoever follows it on every side, each with what that side may read. */
    tell(name: string, payloadOf: (side: TestProject) => object): void {
        for (const side of this.machine.sides) {
            side.hear(this.state, name, payloadOf(side.on(this.state)));
        }
    }

    /* Tells of the nodes `change` added, changed and removed, once for all it does, by the rule both hosts tell them by. */
    tellingNodes<Value>(change: () => Value): Value {
        if (this.state.tellingNodes) {
            return change();
        }

        const read = (): NodeInfo[] => [...this.nodes.keys()].map((id) => this.info(id));
        const before = read();

        this.state.tellingNodes = true;

        try {
            return change();
        } finally {
            this.state.tellingNodes = false;

            const { added, changed, removed } = refDifferences(before, read());

            added.forEach(({ id }) => this.tell('node.added', (side) => ({ node: side.info(id) })));
            changed.forEach(({ id }) => this.tell('node.changed', (side) => ({ node: side.info(id) })));
            removed.forEach(({ id }) => this.tell('node.removed', () => ({ node: { id } })));
            this.state.toldNodes.splice(0).forEach((told) => told());
        }
    }

    /* Runs once the nodes of the change under way are told, so nobody hears of one as selected before it is there. */
    private afterNodes(run: () => void): void {
        if (this.state.tellingNodes) {
            this.state.toldNodes.push(run);
        } else {
            run();
        }
    }

    protected abstract hear(state: ProjectState, name: string, payload: object): void;

    /* What `emit` of `server/` says, which reaches every window. */
    heardFromServer(_name: string, _payload: unknown): void {}

    /* A view went that stood at `at`, which a window with it in front leaves. */
    protected viewGone(_state: ProjectState, _id: string, _at: number): void {}

    /* The canvas a new node goes on when the call names none: the one in front in a client, the project's first on the machine. */
    abstract canvasInFrontOrNull(): string | null;

    /* Whether a node tells its agent, which only a client knows. */
    protected abstract readonly tellsAgent: boolean;

    /* The agent a test gave a chat or terminal in a view of its own, which has no node to carry it. */
    protected viewAgent(_id: string): Partial<PublicClient.AgentInfo> | undefined {
        return undefined;
    }

    /* Every agent of the project, in the order of its views, as `agents.list` and `useAgents` answer them. */
    agents(): PublicClient.ProjectAgent[] {
        const read = (id: string, title: string, kind: string, given: Partial<PublicClient.AgentInfo> | undefined): PublicClient.ProjectAgent[] => {
            const chat = this.chats.get(id);
            const agent = agentIn(kind, chat === undefined ? given : { provider: chat.provider, status: chat.status, ...given });

            return agent === undefined
                ? []
                : [{ id, title, kind: kind === 'terminal' ? 'terminal' : 'chat', provider: agent.provider, status: agent.status, activity: agent.activity }];
        };

        return this.views.flatMap((view) =>
            view.kind === 'canvas'
                ? [...this.nodes.values()].filter((node) => node.viewId === view.id).flatMap((node) => read(node.id, node.title, node.kind, node.agent))
                : read(view.id, view.name, view.kind, this.viewAgent(view.id))
        );
    }

    /* A terminal whose shell ended, which types and stops nothing from then on. */
    protected terminalEnded(id: string): void {
        const terminal = this.terminals.find((each) => each.id === id);

        if (terminal !== undefined) {
            terminal.stopped = true;
        }
    }

    /* Takes nodes off their canvas with the lines to them. */
    protected takeOut(ids: readonly string[]): void {
        this.tellingNodes(() => {
            const gone = new Set(ids.filter((id) => this.nodes.has(id)));

            // A group goes with its last member, and the members of a group that goes stay without one.
            for (const { groupId } of [...gone].flatMap((id) => this.nodes.get(id) ?? [])) {
                if (groupId !== null && [...this.nodes.values()].every((node) => node.groupId !== groupId || gone.has(node.id))) {
                    gone.add(groupId);
                }
            }

            for (const node of this.nodes.values()) {
                if (node.groupId !== null && gone.has(node.groupId)) {
                    node.groupId = null;
                }
            }

            for (const id of gone) {
                this.nodes.delete(id);
            }

            refill(
                this.edges,
                this.edges.filter((edge) => !gone.has(edge.from) && !gone.has(edge.to))
            );
            this.changed();
        });
    }

    /* Takes a view out of the project with all it holds. */
    removeView(id: string): void {
        const at = this.views.findIndex((view) => view.id === id);

        this.views.splice(at, 1);
        this.drawings.delete(id);
        this.diagrams.delete(id);

        for (const [textId, text] of [...this.texts]) {
            if (text.viewId === id) {
                this.texts.delete(textId);
            }
        }

        this.takeOut([...this.nodes.values()].filter((node) => node.viewId === id).map((node) => node.id));
        this.tell('view.removed', () => ({ view: { id } }));

        for (const side of this.machine.sides) {
            side.viewGone(this.state, id, at);
        }
    }

    /* Closes a node or a view for the extension itself, which asks no person. */
    close(id: string): void {
        if (this.nodes.has(id)) {
            this.takeOut([id]);
        } else {
            this.removeView(id);
        }
    }

    /* What a new node of the extension's own starts with, which only a client reads from its `defineNode`. */
    definedNode(type: string): DefinedNode {
        return { title: type, size: NEW_NODE, data: () => null };
    }

    /* Where a chat or a terminal stands that a call opens, or null for a view of its own. */
    agentPlace({ beside, view }: PublicClient.NodePlace): Place | null {
        return beside === undefined && view === undefined ? null : this.placeOf({ beside, view });
    }

    /* What a terminal profile starts, asked of `server/` where a test runs it. */
    async spawnOf(_profile: string, _cwd: string | undefined): Promise<PublicTesting.TestTerminal['spawn']> {
        return undefined;
    }

    /* A view a call made, which a client opens as a person's own new one. */
    madeView(_id: string): void {}

    /* A node a call made, which a person's own click would leave selected. */
    protected made(_id: string): void {}

    /* Counts a message to a chat, or refuses one past the limit. */
    countSend(_chatId: string): void {}

    /* Why a call is refused before it starts, as the client host asks it first. */
    permitCall(what: string): void {
        const permission = extensionCallPermission(what);

        if (permission !== null) {
            this.permit(permission);
        }
    }

    /* How a refusal names the extension: a window by its name, the machine by its id. */
    protected refusedAs(): string {
        return this.name;
    }

    permit(permission: string): void {
        if (!this.permissions.has(permission)) {
            throw new Refused('permission-denied', missingPermissionMessage(this.refusedAs(), permission));
        }
    }

    projectId(): string {
        if (this.project === null) {
            throw new Refused('no-project', 'This needs an open project');
        }

        return this.project.id;
    }

    inProject(path: string): string {
        const folder = this.project?.folder;

        if (folder === null || folder === undefined) {
            throw new Refused('no-project', 'This needs a project with a folder');
        }

        const full = extensionProjectPath(folder, path);

        if (full === null) {
            throw new Refused('outside-project', `${path} is outside the project folder`);
        }

        return full;
    }

    /* A path a read, a watch, an open or a file node may name: inside the project folder and outside `.git` and `.ruimte`, as the machine holds it. */
    readableInProject(path: string): string {
        const full = this.inProject(path);

        if (isClosedToExtensions(this.keyOf(path))) {
            throw new Refused('refused', `${path} is the state of a repository or of Ruimte, which no extension reads or writes`);
        }

        return full;
    }

    /* The key in `files` of a path that names something in the project folder. */
    keyOf(path: string): string {
        return this.inProject(path)
            .slice(this.project?.folder?.length ?? 0)
            .replace(/^[\\/]+/, '')
            .replaceAll('\\', '/');
    }

    /* Starts at 1 for a file the test gave, and moves with every write, also one that removed the file. */
    versionOf(key: string): string {
        return String(this.state.fileVersions.get(key) ?? 1);
    }

    fileAt(path: string): { contents: string | Uint8Array; version: string } {
        const key = this.keyOf(path);
        const contents = this.files !== null && Object.hasOwn(this.files, key) ? this.files[key] : undefined;

        if (contents === undefined) {
            throw new Refused('not-found', `No file ${path} in the project`);
        }

        return { contents, version: this.versionOf(key) };
    }

    /* Whether something is at a path: a file, or a folder that was made or that a file lies in. */
    isThere(path: string): boolean {
        const key = this.keyOf(path);

        return [...Object.keys(this.files ?? {}), ...this.state.madeFolders].some((each) => each === key || each.startsWith(`${key}/`));
    }

    /* Something at a path that leaves with everything in it, which nothing closed may do. */
    movable(path: string): void {
        const inside = `${this.keyOf(path)}/`;
        const held = [...Object.keys(this.files ?? {}), ...this.state.madeFolders].find((each) => each.startsWith(inside) && isClosedToExtensions(each));

        if (held !== undefined) {
            const { code, message } = heldStateRefusal(path, held.slice(inside.length));

            throw new Refused(code, message);
        }
    }

    makeFolder(path: string): void {
        this.state.madeFolders.add(this.keyOf(path));
        this.changeFile(path);
    }

    /* Takes a file or a folder with everything in it away, and puts it at `to` when that is a path. */
    moveAway(path: string, to: string | null): void {
        const key = this.keyOf(path);
        const target = to === null ? null : this.keyOf(to);
        const movedTo = (each: string): string | null => (each !== key && !each.startsWith(`${key}/`) ? null : `${target ?? ''}${each.slice(key.length)}`);

        for (const folder of [...this.state.madeFolders]) {
            const moved = movedTo(folder);

            if (moved !== null) {
                this.state.madeFolders.delete(folder);

                if (target !== null) {
                    this.state.madeFolders.add(moved);
                }
            }
        }

        for (const [file, contents] of Object.entries(this.files ?? {})) {
            const moved = movedTo(file);

            if (moved !== null) {
                this.writeFile(file, null);

                if (target !== null) {
                    this.writeFile(moved, contents);
                }
            }
        }
    }

    /* Whether the person lets something go that the client asks about first. `server/` has nobody to ask. */
    confirms(_title: string, _body: string): boolean {
        return true;
    }

    searchFiles(
        text: string,
        { folder = '.', globs, extensions, limit = EXTENSION_SEARCH_MAX_LIMIT, ...how }: PublicClient.SearchFiles
    ): PublicClient.FoundText {
        const pattern = searchPattern(text, how);
        const matches = Object.keys(this.files ?? {})
            .filter(findsFile({ folder: this.keyOf(folder), globs, extensions }))
            .sort()
            .flatMap((path) => {
                const contents = this.files?.[path];

                return typeof contents !== 'string'
                    ? []
                    : contents.split('\n').flatMap((line, index) => {
                          const match = pattern.exec(line);

                          return match === null ? [] : [{ path, line: index + 1, column: match.index + 1, length: match[0].length, text: line }];
                      });
            });

        return { matches: matches.slice(0, limit), truncated: matches.length > limit };
    }

    listFolder(path: string): PublicClient.ListedFiles {
        const key = this.keyOf(path);
        const under = key === '' ? '' : `${key}/`;
        const names = new Map<string, PublicClient.FileEntry['kind']>();

        for (const folder of this.state.madeFolders) {
            if (folder.startsWith(under) && folder !== key) {
                names.set(folder.slice(under.length).split('/')[0]!, 'directory');
            }
        }

        for (const file of Object.keys(this.files ?? {})) {
            if (file.startsWith(under)) {
                const [name, ...deeper] = file.slice(under.length).split('/') as [string, ...string[]];

                names.set(name, deeper.length === 0 ? 'file' : 'directory');
            }
        }

        const entries = [...names]
            .sort(([left, leftKind], [right, rightKind]) => (leftKind === rightKind ? left.localeCompare(right) : leftKind === 'directory' ? -1 : 1))
            .map(([name, kind]) => ({ path: `${under}${name}`, name, kind }));

        return { entries: entries.slice(0, FS_LIST_MAX_ENTRIES), truncated: entries.length > FS_LIST_MAX_ENTRIES };
    }

    findFiles({ folder = '.', globs, extensions, limit = EXTENSION_FIND_DEFAULT_LIMIT }: PublicClient.FindFiles): PublicClient.FoundFiles {
        const matched = Object.keys(this.files ?? {})
            .filter(findsFile({ folder: this.keyOf(folder), globs, extensions }))
            .sort();

        return { paths: matched.slice(0, limit), truncated: matched.length > limit };
    }

    /* Follows a file or a folder, called back with the paths in the project that changed under it. */
    watchFiles(path: string, changed: (paths: string[]) => void): () => void {
        this.readableInProject(path);

        const watch = { key: this.keyOf(path), changed };

        this.state.watches.add(watch);

        return () => {
            this.state.watches.delete(watch);
        };
    }

    /* A file that changed, by its path in the project, told to every watch of it or of a folder above it. */
    changeFile(path: string): void {
        const key = this.keyOf(path);

        for (const watch of [...this.state.watches]) {
            if (watch.key === '' || watch.key === key || key.startsWith(`${watch.key}/`)) {
                watch.changed([key]);
            }
        }
    }

    /* Puts a file in the project, or removes it with null, and answers the version it is now. */
    writeFile(path: string, contents: string | Uint8Array | null): string {
        const key = this.keyOf(path);

        if (this.files === null) {
            throw new Error('This test gave the project no files');
        }

        if (contents === null) {
            delete this.files[key];
        } else {
            this.files[key] = contents;
        }

        this.state.fileVersions.set(key, Number(this.versionOf(key)) + 1);
        this.changeFile(path);

        return this.versionOf(key);
    }

    nodeOnCanvas(node: { id: string }): HostNode {
        const found = this.nodes.get(node.id);

        if (found === undefined) {
            throw new Refused('not-found', `No node ${node.id} on a canvas of this project`);
        }

        return found;
    }

    /* The one canvas all of these stand on: nodes, and loose texts where a call takes them. */
    canvasOf(ids: readonly string[]): string {
        const [first] = ids;

        if (first === undefined) {
            throw new Refused('refused', 'Name at least one node');
        }

        const viewIds = ids.map((id) => this.texts.get(id)?.viewId ?? this.nodeOnCanvas({ id }).viewId);
        const elsewhere = viewIds.findIndex((viewId) => viewId !== viewIds[0]);

        if (elsewhere !== -1) {
            throw new Refused('refused', `${ids[elsewhere]} is on another canvas than ${first}`);
        }

        return viewIds[0]!;
    }

    /* The canvas in front, for what needs one. */
    canvasInFront(): string {
        const viewId = this.canvasInFrontOrNull();

        if (viewId === null) {
            throw new Refused('no-canvas', 'This needs a canvas in front');
        }

        return viewId;
    }

    /* Where a new node goes: right of `beside` on its canvas, as a person would drag it, or on `view`, or on the canvas in front. */
    placeOf({ beside, view }: PublicClient.NodePlace = {}): Place {
        if (beside !== undefined) {
            const { bounds, viewId } = this.nodeOnCanvas(beside);

            if (view !== undefined && view.id !== viewId) {
                throw new Refused('not-found', `No node ${beside.id} on a canvas of this project`);
            }

            return { viewId, at: { x: bounds.x + bounds.width + BESIDE_GAP, y: bounds.y + bounds.height / 2 } };
        }

        if (view !== undefined && !this.views.some((each) => each.id === view.id && each.kind === 'canvas')) {
            throw new Refused('no-canvas', `${view.id} is no canvas of this project`);
        }

        return { viewId: view?.id ?? this.canvasInFront(), at: { x: 0, y: 0 } };
    }

    /*
     * A new node as the client's canvas adds one: centered on its place and on the grid, the size of its kind and the title
     * of its kind unless it has one.
     */
    addNode(kind: string, { viewId, at }: Place, details: Partial<HostNode>, size: { width: number; height: number } = sizeOfKind(kind)): { id: string } {
        const bounds = { x: snapped(at.x - size.width / 2), y: snapped(at.y - size.height / 2), ...size };

        return this.placeNode(kind, viewId, bounds, { title: (DEFAULT_TITLES as Partial<Record<string, string>>)[kind] ?? '', ...details });
    }

    /* An id nothing of the project has. */
    private freeId(kind: string): string {
        let id = `${kind}-${this.state.nextId}`;

        while (
            this.nodes.has(id) ||
            this.chats.has(id) ||
            this.texts.has(id) ||
            this.views.some((view) => view.id === id) ||
            this.terminals.some((terminal) => terminal.id === id)
        ) {
            this.state.nextId += 1;
            id = `${kind}-${this.state.nextId}`;
        }

        this.state.nextId += 1;

        return id;
    }

    /* Refuses once a canvas holds as many nodes as it may. */
    assertRoom(viewId: string, adding = 1): void {
        if ([...this.nodes.values()].filter((node) => node.viewId === viewId).length + adding > MAX_CANVAS_NODES) {
            throw new Refused('limit', `A canvas holds at most ${MAX_CANVAS_NODES} nodes`);
        }
    }

    placeNode(kind: string, viewId: string, bounds: Bounds, details: Partial<HostNode>): { id: string } {
        this.assertRoom(viewId);

        const id = this.freeId(kind);

        this.tellingNodes(() => {
            this.nodes.set(id, { id, kind, title: '', text: '', color: null, bounds, viewId, groupId: null, hidden: false, ...details });
            this.createdIds.push(id);
            this.changed();
        });
        this.afterNodes(() => this.made(id));

        return { id };
    }

    /*
     * A group around these nodes of one canvas, as a person's grouping draws it: groups and nodes elsewhere stay
     * out, the frame is the shared one, and the group is what is selected after. Null when none of them is there.
     */
    addGroup(ids: readonly string[], viewId: string): { id: string } | null {
        const members = ids.flatMap((id) => {
            const node = this.nodes.get(id);

            return node === undefined || node.viewId !== viewId || node.kind === 'group' ? [] : [node];
        });
        const frame = groupFrame(members.map(({ bounds }) => ({ x: bounds.x, y: bounds.y, w: bounds.width, h: bounds.height })));

        if (frame === null) {
            return null;
        }

        return this.tellingNodes(() => {
            const group = this.placeNode('group', viewId, { x: frame.x, y: frame.y, width: frame.w, height: frame.h }, { title: DEFAULT_TITLES.group });

            for (const member of members) {
                this.changeNode(member.id, { groupId: group.id });
            }

            return group;
        });
    }

    /* A chat in a view of its own. A hidden one no list of views shows, as the machine keeps one an extension draws. */
    addChatView(title: string, provider: string, hidden = false): { id: string } {
        const view = hidden ? { id: this.freeId('chat') } : this.addView('chat', title);

        this.chats.set(view.id, { id: view.id, title, text: '', provider, status: 'running' });

        return view;
    }

    addText({ viewId, at }: Place, text: string, color: PublicClient.NodeColor | null = null): { id: string } {
        const id = this.freeId('text');

        this.texts.set(id, { id, viewId, text, color, x: snapped(at.x), y: snapped(at.y) });
        this.changed();

        return { id };
    }

    /* The view of this id and, with one, of this kind. */
    viewNamed(view: { id: string }, kind?: string): TestProject['views'][number] {
        const found = this.views.find((each) => each.id === view.id && (kind === undefined || each.kind === kind));

        if (found === undefined) {
            throw new Refused('not-found', `No ${kind ?? 'view'} ${view.id} in this project`);
        }

        return found;
    }

    addView(kind: string, name: string, after?: string): { id: string } {
        if (this.views.length >= MAX_PROJECT_VIEWS) {
            throw new Refused('limit', `A project holds at most ${MAX_PROJECT_VIEWS} views`);
        }

        let count = this.views.length + 1;

        // Also not the id of a terminal that was closed, which `terminals` still lists.
        while ([...this.views, ...this.terminals].some((each) => each.id === `view-${count}`)) {
            count += 1;
        }

        const id = `view-${count}`;
        const above = this.views.findIndex((view) => view.id === after);

        this.views.splice(above === -1 ? this.views.length : above + 1, 0, { id, kind, name, icon: null });
        this.changed();
        this.tell('view.added', () => ({ view: { id, kind, name, icon: null } }));

        return { id };
    }

    changeText({ id }: { id: string }, { text, color, x, y }: PublicClient.TextPatch): void {
        const found = this.texts.get(id);

        if (found === undefined) {
            throw new Refused('not-found', `No text ${id} on a canvas of this project`);
        }

        this.texts.set(id, {
            ...found,
            text: text ?? found.text,
            color: color === undefined ? found.color : color,
            x: x === undefined ? found.x : snapped(x),
            y: y === undefined ? found.y : snapped(y)
        });
        this.changed();
    }

    changeNode(id: string, change: Partial<HostNode>): void {
        const node = this.nodes.get(id);

        if (node !== undefined) {
            this.tellingNodes(() => {
                Object.assign(node, change);
                this.changed();
            });
        }
    }

    /*
     * A line as the client's canvas draws one: between two nodes of one canvas, never from a node to itself or twice, and
     * both ways between two agents, since a line lets only its head read its tail.
     */
    addEdge(from: string, to: string): void {
        const start = this.nodes.get(from);
        const end = this.nodes.get(to);

        if (start === undefined || end === undefined || start.viewId !== end.viewId) {
            return;
        }

        const draw = (tail: string, head: string): void => {
            if (tail !== head && !this.edges.some((edge) => edge.from === tail && edge.to === head)) {
                this.edges.push({ from: tail, to: head });
            }
        };

        draw(from, to);

        if (AGENT_KINDS.has(start.kind) && AGENT_KINDS.has(end.kind)) {
            draw(to, from);
        }
    }

    /* What the client host says of a node that is not on the canvas it reads. */
    unknownNode(id: string, viewId: string): NodeInfo {
        return {
            id,
            kind: 'unknown',
            title: '',
            color: null,
            bounds: { x: 0, y: 0, width: 0, height: 0 },
            group: null,
            hidden: false,
            view: { id: viewId },
            machine: null,
            linkedTo: []
        };
    }

    /*
     * A readable copy, as the client host hands out: an extension never holds the host's own node, and reads its agent
     * only with `agents.status`.
     */
    info(id: string): NodeInfo {
        const node = this.nodes.get(id);

        if (node === undefined) {
            return this.unknownNode(id, this.canvasInFrontOrNull() ?? '');
        }

        const agent = this.tellsAgent && this.permissions.has('agents.status') ? this.nodeAgent(id) : undefined;

        return {
            id,
            kind: node.kind,
            title: node.title,
            color: node.color,
            bounds: { ...node.bounds },
            group: node.groupId === null ? null : { id: node.groupId },
            hidden: node.hidden,
            view: { id: node.viewId },
            machine: null,
            // Once each, also where a pair of lines runs both ways between two agents.
            linkedTo: [...new Set(this.edges.flatMap((edge) => (edge.from === id ? [edge.to] : edge.to === id ? [edge.from] : [])))].map((linked) => ({
                id: linked
            })),
            ...(agent === undefined ? {} : { agent }),
            ...(node.path === undefined ? {} : { path: node.path }),
            ...(node.url === undefined ? {} : { url: node.url }),
            ...(node.extension === undefined ? {} : { extension: { ...node.extension } })
        };
    }

    /* What the canvases of the project show of what the extension did, for a test to read. */
    canvasShown(): Pick<PublicTesting.TestHost['canvas'], 'nodes' | 'ownNodes' | 'notes' | 'links'> {
        return {
            nodes: () => [...this.nodes.keys()].map((id) => this.info(id)),
            ownNodes: () => [...this.nodes.values()].flatMap(ownNode),
            notes: () =>
                this.notes.flatMap((id) => {
                    const note = this.nodes.get(id);

                    return note === undefined ? [] : [{ id, title: note.title, text: note.text, color: note.color }];
                }),
            links: () => this.edges.map((edge) => ({ ...edge }))
        };
    }

    nodeAgent(id: string): PublicClient.AgentInfo | undefined {
        const node = this.nodes.get(id);

        return node === undefined ? undefined : agentIn(node.kind, node.agent);
    }
}
