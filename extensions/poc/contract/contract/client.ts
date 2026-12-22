/*
 * What the client of an extension does, held the same way against the test host (`test/client.dom.test.ts`) and the
 * client host of Ruimte (`apps/client/src/extensions/host/contract.dom.test.tsx`), so the two cannot drift apart.
 * Each world seeds `SEED` and gives the API of `poc.contract` with the permissions a scenario asks for.
 */
import { describe, expect, test } from 'bun:test';
import {
    EXTENSION_CLIENT_PERMISSIONS,
    EXTENSION_FILE_MAX_BYTES,
    EXTENSION_SLOT_NAMES,
    EXTENSION_UI_NAMES,
    extensionActionCall
} from '@ruimte/contracts/extension-client';
import { EXTENSION_ACTIONS } from '@ruimte/contracts/extension-permissions';
import { NODE_ACCENT_COLORS } from '@ruimte/contracts/node-accents';
import { act } from 'react';
import type * as Client from '../../../../packages/extension/client';
import type * as Ui from '../../../../packages/extension/ui';

type Result<Value> = Client.Result<Value>;

/* The header of a PNG of this size, all a copy reads of it before the clipboard decodes it. */
function pngOf(width: number, height: number): Uint8Array {
    const bytes = new Uint8Array(40);
    const view = new DataView(bytes.buffer);

    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    view.setUint32(8, 13);
    bytes.set([0x49, 0x48, 0x44, 0x52], 12);
    view.setUint32(16, width);
    view.setUint32(20, height);

    return bytes;
}

export const NAME = 'POC contract';

export const SEED = {
    project: { id: 'project-a', name: 'A', folder: '/work/a' },
    view: { id: 'view-1', kind: 'canvas', name: 'Plan' },
    node: { id: 'note-1', kind: 'note', title: 'First' },
    machine: { id: 'local' }
} as const;

export interface ContractScreen {
    text(): string;
    click(label: string): Promise<void>;
    until(check: () => unknown): Promise<void>;
}

/*
 * A node beside `SEED.node` on `SEED.view`: one an agent reads `text` of, or one of the extension's own as it was stored.
 * One with a `view` sits on that canvas of the project instead, which is not in front.
 */
export type SeedNode =
    | {
          id: string;
          kind: 'terminal' | 'chat';
          title: string;
          text: string;
          view?: string;
          agent?: SeedAgent;
          color?: Client.NodeColor;
          // A collapsed group hides it.
          hidden?: boolean;
          at?: { x: number; y: number };
      }
    | { id: string; kind: 'extension'; type: string; data: Client.Json; dataVersion?: number };

/*
 * What the agent in a seeded chat or terminal is doing: in a turn, or waiting on a person who may have put it off, and the
 * sub-agents a chat runs, with the node of a task's child. A terminal without one runs no agent.
 */
export interface SeedAgent {
    provider: string;
    doing: 'turn' | 'waits' | 'snoozed';
    subagents?: { node?: string }[];
}

/* What a scenario needs beside `SEED`: what the machine answers is the machine's own rule over it. */
export interface WorldSeed {
    nodes?: SeedNode[];
    /* Views beside `SEED.view`, which stays in front. */
    views?: { id: string; kind: string; name: string }[];
    /* The methods of `server/`, as `useServer` reaches them. */
    server?: Record<string, (...args: never[]) => unknown>;
    /* What the machine answers an action it runs for the extension, by the action's name, in the shape the API promises. */
    actions?: Record<string, (input: unknown) => unknown>;
    /* The pieces `agents.stream` answers. */
    stream?: string[];
    /* What the run does after its pieces: fail with this message, or wait until it is stopped. It ends by default. */
    streamEnd?: { fails: string } | 'waits';
    /* The run starts only once `letStreamStart` lets it, and gives its pieces even when it was stopped meanwhile. */
    streamStart?: 'held';
    /* The agents the machine can start. */
    providers?: { id: string; name: string }[];
    /* What is on screen of the canvas in front, at 100%; 1280 by 800 from its origin by default. */
    visible?: Client.CanvasArea;
    /* The proposed parts the manifest names. The extension is one its author develops, where a named part works. */
    proposed?: string[];
    /* A person installed it, where a proposed part does not load. */
    provenance?: 'installed';
    /* What the manifest lists under `provides`, by kind. */
    provides?: Record<string, string[]>;
    /* The plan windows the machine reports, as `useUsageLimits` reads them. */
    limits?: ReturnType<typeof Client.useUsageLimits>;
    /* What a person answers: the text they type, the label they pick and what they close an overlay with. They say yes to a confirmation. */
    person?: { prompt: string; pick: string; overlay: Client.Json };
    /*
     * The save and open dialogs of the desktop app, answered as the person does: where they save, the file they pick, or
     * null for a canceled dialog. Without them the world has no dialog to save or pick with, as in a browser.
     */
    dialogs?: { save: string | null; pick: Client.PickedFile | null };
    /*
     * What the desktop app answers when it prints a document: the bytes of a PDF and what the person does in the print
     * dialog (`print` by default), or a failure such as `timeout`. Without it the world has nothing to print with, as in a
     * browser.
     */
    printer?: { pdf: Uint8Array; dialog?: 'print' | 'cancel' } | { fails: { code: 'timeout' | 'limit' | 'failed'; message: string } };
    /*
     * The HTML document a render makes. Ruimte draws it on its stage, also without a desktop app, and only Ruimte draws
     * it, so a test host answers this one instead.
     */
    htmlDocument?: string;
    /* Text files of the project by their path inside it, as the machine holds them. */
    files?: Record<string, string>;
    /* What the clipboard does with a rich copy: it takes it by default, refuses as a window without focus, or holds no such format. */
    clipboard?: 'refused' | 'unavailable';
}

/* Where Ruimte keeps what a define function registered, by the function: the client has a list for each. */
export type DefinedKind =
    | 'definePanel'
    | 'defineSidebarCard'
    | 'defineFileViewer'
    | 'defineDiffViewer'
    | 'defineMarkdownBlock'
    | 'defineToolResult'
    | 'definePaletteSource'
    | 'defineCommand'
    | 'defineTemplate'
    | 'defineVoiceAction'
    | 'defineMenu'
    | 'defineWidget';

export interface ClientWorld {
    api: typeof Client;
    /* `@ruimte/extension/ui` as the world hands it to an extension. */
    ui: typeof Ui;
    /* React of the world's own, so a component of a scenario draws with the copy that draws it. */
    createElement(type: unknown, props?: object | null, ...children: unknown[]): unknown;
    render(component: () => unknown): Promise<ContractScreen>;
    renderNode(type: string, nodeId: string): Promise<ContractScreen>;
    reconnect(): Promise<void>;
    /* The window letting go of the extension, as when a person turns it off. */
    letGo(): Promise<void>;
    /* Another window of the same computer writing a key of this extension's storage or a setting. */
    fromOtherWindow(write: { storage: string; value: Client.Json } | { setting: string; value: boolean | string }): Promise<void>;
    /* `server/` writing a key of the machine's storage, or deleting it without a value. */
    fromServer(write: { storage: string; value?: Client.Json }): Promise<void>;
    fileChanged(path: string): Promise<void>;
    /* Where each chat `agents.start` started went, in order. */
    started(): ('canvas' | 'view')[];
    /* Whether the machine was told to stop a run of `agents.stream`. */
    streamStopped(): boolean;
    /* Settles once a run of `agents.stream` was asked to start. */
    streamAsked(): Promise<void>;
    /* Lets a run held by `streamStart` start. */
    letStreamStart(): void;
    nodes(): string[];
    /* The title an action shows with at a place, or null where it does not show. */
    slot(action: string, place: Client.SlotName, extra: object): string | null;
    /* Presses an action at a place as a person would: a throw is `failed`, which a person is shown. */
    run(action: string, place: Client.SlotName, extra: object): Promise<Result<void>>;
    select(ids: string[]): void;
    /* A person opening a chat this extension draws itself, as from "Needs you". */
    showChat(id: string): void;
    /* A chat of the seed that runs a turn ending it, so its agent goes idle. */
    finishTurn(chatId: string): Promise<void>;
    notes(): { title: string; text: string }[];
    links(): { from: string; to: string }[];
    /* What a person was shown of a failed action: its title and why. */
    failures(): { text: string; detail: string }[];
    /* What the machine typed into a terminal for the extension, in order. */
    typed(): { terminal: string; text: string }[];
    /* Each view `views.focus` handed the keyboard to. */
    focused(): string[];
    /* The sections of their own this extension has in the settings navigation. */
    settingsSections(): string[];
    /* The tabs of this extension's page under Settings, Extensions, each with the labels of the fields Ruimte draws in it. */
    settingsTabs(): { label: string; fields: string[] }[];
    /* The title of the section this extension has in the settings of the project in front, if it has one. */
    projectSettings(): string[];
    /* The language of this extension a file is colored in, by its path, or null for a file none of its languages covers. */
    languageOf(path: string): string | null;
    /*
     * A file of the project opening in an editor. `marks` is what the extension's decorations show in its margin now, and
     * `close` is the editor going.
     */
    openEditor(path: string): Promise<{ marks(): { line: number; endLine: number; kind: string }[]; close(): Promise<void> }>;
    /* A person choosing a value for a field of that section. */
    chooseProjectSetting(key: string, value: boolean | string): Promise<void>;
    /* The ids of what this extension registered with one define function, where Ruimte keeps it. */
    defined(kind: DefinedKind): string[];
    /* `server/` saying `emit(name, payload)`. */
    fromServerEvent(name: string, payload: Client.Json): Promise<void>;
    /* What the machine sent to a chat for the extension, in order. */
    sent(): { chat: string; text: string }[];
    /* What the extension told a person that is no failure, in order. */
    notified(): string[];
    /* Each file `host.saveFile` wrote, where the person saved it, in order. */
    saved(): { path: string; bytes: Uint8Array }[];
    /* Each toast of `host.busy`, in order: what it says at its end, and whether it has the button that shows a saved file. */
    toasts(): { title: string; state: 'busy' | 'done' | 'failed' | 'closed'; text: string | null; reveal: boolean }[];
    /* Each rich copy the clipboard took, one entry each, in order. */
    copied(): Promise<Client.ClipboardContent[]>;
}

export type OpenClientWorld = (permissions: Record<string, string>, seed?: WorldSeed) => Promise<ClientWorld>;

const ALL = { 'canvas.write': 'Writes' };
const PROJECT_SECTION = { 'projectSettings.provide': 'Adds a section to the settings of a project' };
const LANGUAGES = { 'languages.provide': 'Colors its files' };
const MARKS = { 'editorDecorations.provide': 'Marks lines in the margin' };
const REF = { id: 'note-1' };
const CHAT = { id: 'chat-1' };

/* What the `server/` of a scenario says, as an extension names it once for `emit` and `serverEvents`. */
interface CountEvents {
    'count.changed': { by: number };
    other: null;
}

/* An argument for every call of the permission table that is no hook, so a call it gains is held here too. */
const CALLS: Readonly<Record<string, (api: typeof Client) => unknown>> = {
    'files.readText': (api) => api.files.readText('notes.md'),
    'files.readBytes': (api) => api.files.readBytes('logo.png'),
    'files.write': (api) => api.files.write('notes.md', 'Hi'),
    'files.writeBytes': (api) => api.files.writeBytes('logo.png', new Uint8Array([1])),
    'files.list': (api) => api.files.list('.'),
    'files.find': (api) => api.files.find({ extensions: ['md'] }),
    'files.watch': (api) => api.files.watch('notes.md', () => undefined),
    'git.status': (api) => api.git.status(),
    'git.diff': (api) => api.git.diff({ path: 'notes.md' }),
    'git.log': (api) => api.git.log(),
    'terminals.read': (api) => api.terminals.read(REF),
    'terminals.open': (api) => api.terminals.open(),
    'terminals.write': (api) => api.terminals.write(REF, 'ls\n'),
    'database.connections': (api) => api.database.connections(),
    'database.query': (api) => api.database.query({ id: 'main' }, 'select 1'),
    'chats.list': (api) => api.chats.list(),
    'chats.read': (api) => api.chats.read(CHAT),
    'chats.send': (api) => api.chats.send(CHAT, 'Hi'),
    'views.createCanvas': (api) => api.views.createCanvas('New'),
    'views.rename': (api) => api.views.rename({ id: 'view-1' }, 'New'),
    'context.read': (api) => api.context.read({ nodes: [REF] }),
    'agents.run': (api) => api.agents.run({ prompt: 'Hi' }),
    'agents.stream': async (api) => {
        for await (const piece of api.agents.stream({ prompt: 'Hi' })) {
            return piece;
        }

        return null;
    },
    'agents.start': (api) => api.agents.start({ prompt: 'Hi' }),
    'canvas.createNote': (api) => api.canvas.createNote({ text: 'Hi' }),
    'canvas.createFile': (api) => api.canvas.createFile('notes.md'),
    'canvas.createBrowser': (api) => api.canvas.createBrowser('https://ruimte.app'),
    'canvas.createNode': (api) => api.canvas.createNode('probe'),
    'canvas.update': (api) => api.canvas.update(REF, { title: 'New' }),
    'canvas.writeNote': (api) => api.canvas.writeNote(REF, 'Hi'),
    'canvas.arrange': (api) => api.canvas.arrange([REF], 'row'),
    'canvas.remove': (api) => api.canvas.remove([REF]),
    'canvas.group': (api) => api.canvas.group([REF]),
    'canvas.link': (api) => api.canvas.link(REF, REF),
    'canvas.unlink': (api) => api.canvas.unlink(REF, REF),
    'launches.list': (api) => api.launches.list(),
    'launches.read': (api) => api.launches.read({ launch: { id: 'web' } }),
    'launches.start': (api) => api.launches.start({ launch: { id: 'web' } }),
    'launches.restart': (api) => api.launches.restart({ launch: { id: 'web' } }),
    'launches.stop': (api) => api.launches.stop({ launch: { id: 'web' } }),
    'launches.create': (api) => api.launches.create({ name: 'Web', kind: 'service', command: 'bun dev' }),
    'launches.edit': (api) => api.launches.edit({ launch: { id: 'web' }, command: 'bun run dev' }),
    'routines.list': (api) => api.routines.list(),
    'routines.run': (api) => api.routines.run({ routine: { id: 'nightly' } }),
    'routines.pause': (api) => api.routines.pause({ routine: { id: 'nightly' } }),
    'routines.resume': (api) => api.routines.resume({ routine: { id: 'nightly' } }),
    'artifacts.list': (api) => api.artifacts.list(),
    'artifacts.read': (api) => api.artifacts.read({ artifact: { id: 'report' }, version: { id: 'version-1' } }),
    'artifacts.publish': (api) => api.artifacts.publish({ files: [{ name: 'a.txt', text: 'a' }] }),
    'browser.inspect': (api) => api.browser.inspect({ node: REF }),
    'browser.navigate': (api) => api.browser.navigate({ node: REF, url: 'https://ruimte.app' }),
    'browser.back': (api) => api.browser.back({ node: REF }),
    'browser.forward': (api) => api.browser.forward({ node: REF }),
    'browser.reload': (api) => api.browser.reload({ node: REF }),
    'browser.screenshot': (api) => api.browser.screenshot({ node: REF }),
    'devices.list': (api) => api.devices.list(),
    'devices.inspect': (api) => api.devices.inspect({ node: REF }),
    'devices.screenshot': (api) => api.devices.screenshot({ node: REF }),
    'devices.tap': (api) => api.devices.tap({ node: REF, x: 1, y: 1 }),
    'devices.launch': (api) => api.devices.launch({ node: REF, app: 'app.ruimte' }),
    'chats.inspect': (api) => api.chats.inspect({ chat: CHAT })
};
const HOOKS = new Set(['useAgents', 'useAgent', 'useSubagents', 'useChat', 'useUsageLimits', 'Chat']);

/* Each hook of the permission table, called as a surface calls it. */
const HOOK_CALLS: Readonly<Record<string, (api: typeof Client) => unknown>> = {
    useAgents: (api) => api.useAgents(),
    useAgent: (api) => api.useAgent(REF),
    useSubagents: (api) => api.useSubagents(REF),
    useChat: (api) => api.useChat({ id: 'chat-1' }),
    useUsageLimits: (api) => api.useUsageLimits(),
    // A component, which a surface draws; called as a function it runs in the surface that calls it.
    Chat: (api) => api.Chat({ chat: CHAT })
};

const FILE: Client.FileInfo = { path: `${SEED.project.folder}/src/app.ts`, name: 'app.ts', extension: 'ts' };

/* What a slot is told beside the base context, at every place, so a place the API gains is held here too. */
const SLOT_CONTEXTS: { [Place in Client.SlotName]: Record<string, unknown> } = {
    selectionBar: { nodes: [REF] },
    nodeHeader: { node: REF },
    nodeMenu: { node: REF, nodes: [REF] },
    canvasMenu: { at: { x: 40, y: 80 } },
    lineMenu: { from: REF, to: REF },
    viewToolbar: {},
    viewMenu: { target: { id: SEED.view.id, kind: 'canvas' } },
    exportMenu: { target: { id: 'sketch', kind: 'drawing' } },
    panelHeader: { panel: 'probe' },
    commandPalette: { nodes: [REF] },
    projectMenu: {},
    sidebarFooter: {},
    editorStatusBar: { file: FILE },
    sidebarRow: { node: REF },
    tabMenu: { target: { id: SEED.view.id } },
    emptyCanvas: {},
    startScreen: {},
    projectBanner: {},
    threadHeader: { chat: CHAT, node: REF },
    emptyThread: { chat: CHAT },
    toolActions: { chat: CHAT, tool: { name: 'Read', input: { path: 'a.ts' }, output: null, state: 'done' } },
    fileRowBadge: { file: FILE },
    fileBreadcrumb: { file: FILE },
    terminalMenu: { node: REF },
    browserMenu: {},
    textMenu: { text: { id: 'text-1' } },
    noteToolbar: { node: REF },
    routineMenu: { routine: { id: 'nightly' } },
    composer: { chat: CHAT, node: REF },
    messageActions: { chat: CHAT, message: { id: 'message-1', kind: 'assistant', text: 'Done' } },
    fileMenu: { file: FILE, files: [FILE] },
    editorToolbar: { file: FILE },
    editorMenu: { file: FILE, files: [FILE] },
    diffToolbar: { repository: SEED.project.folder },
    terminalToolbar: { node: REF },
    browserToolbar: { node: REF, url: 'https://ruimte.app' },
    viewAccessory: { target: { id: 'chat-1', kind: 'chat' }, composer: { top: 4, right: 20, width: 400 } }
};

/* A node a slot is handed, as both worlds tell it: the node as it is now. */
function toldOf(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(toldOf);
    }

    return value === REF ? { id: SEED.node.id, title: SEED.node.title } : value;
}

const LAUNCH: Client.LaunchSummary = {
    id: 'web',
    name: 'Web',
    kind: 'service',
    state: 'running',
    exitCode: null,
    approved: true,
    port: 5173,
    url: 'http://localhost:5173',
    members: [{ id: 'api' }],
    source: null
};
const ARTIFACT: Client.ArtifactInfo = { id: 'report', title: 'Report', kind: 'report', key: null, createdAt: 1 };
const ARTIFACT_FILE: Client.ArtifactFileInfo = { name: 'a.txt', mime: 'text/plain', size: 1 };
const PAGE: Client.BrowserState = {
    node: REF,
    open: true,
    page: { url: 'https://ruimte.app', title: 'Ruimte', loading: false, canGoBack: true, canGoForward: false },
    error: null
};
const PHONE: Client.DeviceInfo = { name: 'iPhone', platform: 'ios', kind: 'simulator', runtime: 'iOS 27' };
// The first bytes of a PNG, which cross the wire as base64 and reach the extension as bytes again.
const PNG = new Uint8Array([137, 80, 78, 71]);

/* What the machine answers each of its actions, in the shape the API promises, so an action the API gains is held here too. */
const MACHINE_ANSWERS: { [Name in Client.MachineActionName]: Client.MachineOutput<Name> } = {
    'launch.list': { launches: [LAUNCH] },
    'launch.read': { id: 'web', name: 'Web', text: 'Listening on 5173' },
    'launch.start': { id: 'web', name: 'Web' },
    'launch.restart': { id: 'web', name: 'Web' },
    'launch.stop': { id: 'web', name: 'Web', stopping: 1 },
    'launch.create': { id: 'web', name: 'Web' },
    'launch.edit': { id: 'web', name: 'Web' },
    'routine.list': {
        routines: [{ id: 'nightly', title: 'Nightly', kind: 'agent', approved: true, paused: false, next: 2, lastRun: { state: 'done', at: 1 } }]
    },
    'routine.run': { id: 'nightly', title: 'Nightly', runId: 'run-1' },
    'routine.pause': { id: 'nightly', title: 'Nightly' },
    'routine.resume': { id: 'nightly', title: 'Nightly' },
    'artifact.list': { artifacts: [{ ...ARTIFACT, latest: { id: 'version-1', number: 1, createdAt: 1, files: [ARTIFACT_FILE] }, versions: 1 }] },
    'artifact.read': { artifact: ARTIFACT, version: { id: 'version-1', number: 1 }, file: ARTIFACT_FILE, text: 'a', truncated: false },
    'artifact.publish': { artifact: ARTIFACT, version: { id: 'version-1', number: 1 }, existing: false },
    'browser.inspect': PAGE,
    'browser.navigate': { node: REF },
    'browser.back': { node: REF },
    'browser.forward': { node: REF },
    'browser.reload': { node: REF },
    'browser.screenshot': { ...PAGE, png: PNG },
    'device.list': { devices: [{ ...PHONE, id: 'phone-1', state: 'booted' }] },
    'device.inspect': {
        node: REF,
        device: PHONE,
        present: true,
        state: 'booted',
        screen: { width: 390, height: 844 },
        buttons: ['home'],
        can: { shot: true, input: true, type: true, launch: true }
    },
    'device.screenshot': { node: REF, png: PNG, width: 390, height: 844 },
    'device.tap': { node: REF },
    'device.launch': { node: REF },
    'chat.inspect': {
        id: 'chat-1',
        title: 'Import',
        provider: 'claude',
        model: 'sonnet',
        mode: 'supervised',
        working: false,
        queued: 0,
        waitsOn: null,
        subagents: 0,
        background: 0
    }
};

const LAZY = async () => ({ default: () => null });

/* One of each, under the id `probe`, for every define function whose registration only Ruimte's own lists show. */
const DEFINES: { [Kind in DefinedKind]: (api: typeof Client) => void } = {
    definePanel: (api) => void api.definePanel({ id: 'probe', title: 'Probe', component: LAZY }),
    defineSidebarCard: (api) => api.defineSidebarCard({ id: 'probe', title: 'Probe', component: LAZY }),
    defineFileViewer: (api) => api.defineFileViewer({ id: 'probe', title: 'Probe', extensions: ['probe'], component: LAZY }),
    defineDiffViewer: (api) => api.defineDiffViewer({ id: 'probe', title: 'Probe', extensions: ['probe'], component: LAZY }),
    defineMarkdownBlock: (api) => api.defineMarkdownBlock({ language: 'probe', component: LAZY }),
    defineToolResult: (api) => api.defineToolResult({ id: 'probe', tools: ['Probe'], component: LAZY }),
    definePaletteSource: (api) => api.definePaletteSource({ id: 'probe', title: 'Probe', search: async () => [] }),
    defineCommand: (api) => api.defineCommand({ id: 'probe', title: 'Probe', run: () => undefined }),
    defineTemplate: (api) => api.defineTemplate({ id: 'probe', title: 'Probe', create: () => undefined }),
    defineVoiceAction: (api) => api.defineVoiceAction({ id: 'probe', description: 'Probes', run: () => 'Probed' }),
    defineMenu: (api) => api.defineMenu({ id: 'probe', title: 'Probe', slots: { viewToolbar: true }, items: [] }),
    defineWidget: (api) => api.defineWidget({ id: 'probe', slots: { viewToolbar: true }, component: LAZY })
};

export function clientContract(open: OpenClientWorld): void {
    describe('the client contract', () => {
        test('refuses every call without its permission, before anything else, in the words of Ruimte', async () => {
            const world = await open({});

            // `createNode` needs a node of the extension's own, or it throws for the wrong argument first.
            world.api.defineNode({ id: 'probe', title: 'Probe', component: async () => ({ default: () => null }) });

            expect(Object.keys(CALLS)).toEqual(Object.keys(EXTENSION_CLIENT_PERMISSIONS).filter((call) => !HOOKS.has(call) && call !== 'FileDocument'));

            for (const [call, ask] of Object.entries(CALLS)) {
                const message = `${NAME} did not ask for the permission ${EXTENSION_CLIENT_PERMISSIONS[call]} in its manifest`;

                expect({ call, answer: await ask(world.api) }).toStrictEqual({ call, answer: { ok: false, error: { code: 'permission-denied', message } } });
            }
        });

        test('keeps storage per scope, and reads it back in another surface', async () => {
            const world = await open({});
            const { api, createElement: h } = world;
            const Counts = () => {
                const scopes = (['computer', 'project', 'machine'] as const).map((scope) => [scope, ...api.useStorage('count', 0, scope)] as const);

                return h(
                    'div',
                    null,
                    scopes.map(([scope, count, set]) => h('button', { key: scope, type: 'button', onClick: () => set(count + 1) }, `${scope} ${count}`))
                );
            };
            const first = await world.render(Counts);

            await first.click('project 0');
            await first.until(() => first.text().includes('project 1'));

            const second = await world.render(Counts);

            await second.until(() => second.text() === 'computer 0project 1machine 0');
        });

        test('tells a slot what is true at its place, and hands the same to run', async () => {
            const world = await open({});
            const seen: object[] = [];
            const ran: { slot: string; signal: AbortSignal }[] = [];

            world.api.defineAction({
                id: 'probe',
                title: 'Probe',
                slots: {
                    nodeHeader: (context) => {
                        seen.push(context);

                        return context.node.title === 'First' && { title: 'Probe First' };
                    }
                },
                run: (context) => void ran.push(context)
            });
            world.api.defineAction({
                id: 'breaks',
                title: 'Breaks',
                slots: { viewToolbar: true },
                run: () => {
                    throw new Error('On purpose');
                }
            });

            expect(world.slot('probe', 'selectionBar', {})).toBeNull();
            expect(world.slot('probe', 'nodeHeader', { node: { id: 'note-1' } })).toBe('Probe First');
            expect(seen[0]).toMatchObject({
                project: SEED.project,
                view: SEED.view,
                machine: SEED.machine,
                theme: 'dark',
                node: { ...SEED.node, linkedTo: [], groupId: null, viewId: 'view-1' }
            });
            expect(await world.run('probe', 'nodeHeader', { node: { id: 'note-1' } })).toStrictEqual({ ok: true, value: undefined });
            expect(ran[0]).toMatchObject({ slot: 'nodeHeader', node: { id: 'note-1', title: 'First' } });
            expect(ran[0]?.signal).toBeInstanceOf(AbortSignal);
            expect(await world.run('breaks', 'viewToolbar', {})).toStrictEqual({ ok: false, error: { code: 'failed', message: 'On purpose' } });
            expect(world.failures()).toEqual([{ text: 'Breaks', detail: 'On purpose' }]);
        });

        test('writes a note beside a node and links the two, with value undefined for a link', async () => {
            const world = await open(ALL);
            const note = await world.api.canvas.createNote({ title: 'Summary', text: 'Short', near: [{ id: 'note-1' }] });

            expect(note.ok).toBe(true);

            if (!note.ok) {
                return;
            }

            expect(await world.api.canvas.link({ id: 'note-1' }, note.value)).toStrictEqual({ ok: true, value: undefined });
            expect(await world.api.canvas.link({ id: 'gone' }, note.value)).toStrictEqual({
                ok: false,
                error: { code: 'not-found', message: 'No node gone on a canvas of this window' }
            });
            expect(world.notes()).toContainEqual({ title: 'Summary', text: 'Short' });
            expect(world.links()).toContainEqual({ from: 'note-1', to: note.value.id });
        });

        test('reads the nodes it names and those on the view it names, each once, and nothing when it names neither', async () => {
            const { api } = await open({ 'context.read': 'Reads' });
            const ids = async (of: Parameters<typeof api.context.read>[0]) => {
                const read = await api.context.read(of);

                return read.ok ? read.value.map((source) => source.id) : read;
            };

            expect(await ids({})).toEqual([]);
            expect(await ids({ nodes: [REF] })).toEqual(['note-1']);
            expect(await ids({ view: { id: 'view-1' } })).toEqual(['note-1']);
            expect(await ids({ nodes: [REF], view: { id: 'view-1' } })).toEqual(['note-1']);
            expect(await ids({ view: { id: 'view-2' } })).toEqual([]);
        });

        test('hands a client event to what listens, until it stops', async () => {
            const world = await open({});
            const heard: string[][] = [];
            const stop = world.api.onEvent('selection.changed', ({ nodes }) => void heard.push(nodes.map((node) => node.id)));

            world.select(['note-1']);
            stop();
            world.select([]);

            expect(heard).toEqual([['note-1']]);
        });

        test('hands the chat a person opens under Needs you to what listens, until it stops', async () => {
            const world = await open({});
            const shown: string[] = [];
            const stop = world.api.agents.onShow((chat) => void shown.push(chat.id));

            world.showChat('chat-1');
            stop();
            world.showChat('chat-2');

            expect(shown).toEqual(['chat-1']);
        });

        test('makes a node of its own with the size and data its definition starts with', async () => {
            const world = await open(ALL);
            const { api, createElement: h } = world;
            const Counter = () => h('p', null, `count ${api.useNodeData<{ count: number }>()[0].count}`);

            api.defineNode({
                id: 'counter',
                title: 'Counter',
                size: { width: 200, height: 100 },
                initialData: { count: 1 },
                // Drawn with the world's own React, which this file does not type.
                component: async () => ({ default: Counter as () => null })
            });

            const made = await api.canvas.createNode('counter');

            if (!made.ok) {
                throw new Error(made.error.message);
            }

            const node = await world.renderNode('counter', made.value.id);
            const Size = () => {
                const { bounds } = api.useNode(made.value);

                return h('p', null, `${bounds.width} by ${bounds.height}`);
            };
            const size = await world.render(Size);

            await node.until(() => node.text() === 'count 1');

            expect(size.text()).toBe('200 by 100');
        });

        test('reads nothing of another kind: a chat with terminals.read, a terminal with chats.read', async () => {
            const { api } = await open(
                { 'terminals.read': 'Reads', 'chats.read': 'Reads' },
                {
                    nodes: [
                        { id: 'shell-1', kind: 'terminal', title: 'Shell', text: 'The screen' },
                        { id: 'chat-1', kind: 'chat', title: 'Chat', text: 'The thread' }
                    ]
                }
            );

            expect(await api.terminals.read({ id: 'shell-1' })).toStrictEqual({ ok: true, value: 'The screen' });
            expect(await api.chats.read({ id: 'chat-1' })).toStrictEqual({ ok: true, value: { text: 'The thread', seq: 0, whole: true } });
            expect(await api.terminals.read({ id: 'chat-1' })).toStrictEqual({
                ok: false,
                error: { code: 'not-found', message: 'No terminal chat-1 in this project' }
            });
            expect(await api.chats.read({ id: 'shell-1' })).toMatchObject({ ok: false });
        });

        test('opens a terminal on the canvas in front, and types only into a terminal it opened itself', async () => {
            const world = await open(
                { 'terminals.control': 'Opens and types' },
                { nodes: [{ id: 'shell-1', kind: 'terminal', title: 'Shell', text: 'The screen' }] }
            );
            const opened = await world.api.terminals.open({ title: 'Build', near: [{ id: 'shell-1' }] });

            expect(opened).toStrictEqual({ ok: true, value: { id: expect.any(String) } });

            const terminal = opened.ok ? opened.value : { id: '' };

            expect(await world.api.terminals.write(terminal, 'ls\n')).toStrictEqual({ ok: true, value: undefined });
            expect(world.typed()).toEqual([{ terminal: terminal.id, text: 'ls\n' }]);
            expect(await world.api.terminals.write({ id: 'shell-1' }, 'rm -rf .\n')).toStrictEqual({
                ok: false,
                error: { code: 'refused', message: 'poc.contract did not open the terminal shell-1, so it cannot type into it' }
            });
            expect(world.typed()).toHaveLength(1);
        });

        test('starts an agent as a node on the canvas in front, and as a view of its own with no canvas there', async () => {
            const world = await open({ 'agents.start': 'Starts' }, { views: [{ id: 'page', kind: 'browser', name: 'Page' }] });
            const onCanvas = await world.api.agents.start({ prompt: 'Hi' });

            world.api.views.open({ id: 'page' });

            const alone = await world.api.agents.start({ prompt: 'Hi' });

            expect([onCanvas.ok, alone.ok]).toEqual([true, true]);
            expect(world.started()).toEqual(['canvas', 'view']);
        });

        test('moves what an older version of a node stored up before it draws', async () => {
            const world = await open({}, { nodes: [{ id: 'counter-1', kind: 'extension', type: 'counter', data: 5 }] });
            const { api, createElement: h } = world;
            const Counter = () => h('p', null, `count ${api.useNodeData<{ count: number }>()[0].count}`);

            api.defineNode({
                id: 'counter',
                title: 'Counter',
                dataVersion: 2,
                migrate: (stored, from) => ({ count: typeof stored === 'number' && from === 1 ? stored : 0 }),
                // Drawn with the world's own React, which this file does not type.
                component: async () => ({ default: Counter as () => null })
            });

            const node = await world.renderNode('counter', 'counter-1');

            await node.until(() => node.text() === 'count 5');
        });

        test('draws the components of @ruimte/extension/ui, which are the ones it promises and no others', async () => {
            const world = await open({});
            const screen = await world.render(() => world.createElement(world.ui.Button, { variant: 'secondary' }, 'Save'));

            expect(screen.text()).toBe('Save');
            expect(Object.keys(world.ui).sort()).toEqual([...EXTENSION_UI_NAMES].sort());
            expect(Object.values(world.ui).every((component) => component !== undefined)).toBe(true);
        });

        test('asks server/ again for what .use() kept after reload, an event it reloads on, and the connection coming back', async () => {
            let calls = 0;
            const world = await open(
                {},
                {
                    server: {
                        count: () => {
                            calls += 1;

                            return calls;
                        }
                    }
                }
            );
            const { api, createElement: h } = world;
            const events = api.serverEvents<CountEvents>();
            const heard: number[] = [];
            const Count = () => {
                const server = api.useServer<{ count(): Promise<number> }, CountEvents>({ reloadOn: ['count.changed'] });
                const count = server.count.use();

                events.useEvent('count.changed', (payload) => void heard.push(payload.by));

                return h('button', { type: 'button', onClick: () => server.count.reload() }, `call ${count.ok ? count.value : count.error.code}`);
            };
            const screen = await world.render(Count);

            await screen.until(() => screen.text() === 'call 1');
            await screen.click('call 1');
            await screen.until(() => screen.text() === 'call 2');
            await world.reconnect();
            await screen.until(() => screen.text() === 'call 3');
            await world.fromServerEvent('count.changed', { by: 2 });
            await screen.until(() => screen.text() === 'call 4');
            await world.fromServerEvent('other', null);

            expect(heard).toEqual([2]);
            expect(screen.text()).toBe('call 4');
        });

        test('runs what it set to run once the window lets go of it, and keeps a throw of one from the next', async () => {
            const world = await open({});
            const gone: string[] = [];

            world.api.onDispose(() => {
                gone.push('first');

                throw new Error('Broke');
            });
            world.api.onDispose(async () => {
                gone.push('second');
            });
            await world.letGo();

            expect(gone).toEqual(['first', 'second']);
        });

        test('answers cancelled for an agent run its signal stopped, and the machine stops the run', async () => {
            const world = await open({ 'agents.run': 'Answers' }, { stream: ['Never'], streamEnd: 'waits' });
            const controller = new AbortController();
            const running = world.api.agents.run({ prompt: 'Hi', signal: controller.signal });

            await world.streamAsked();
            controller.abort(new Error('Not needed'));

            expect(await running).toEqual({ ok: false, error: { code: 'cancelled', message: 'The run was stopped' } });
            expect(world.streamStopped()).toBe(true);
            expect(await world.api.agents.run({ prompt: 'Hi', signal: AbortSignal.abort(new Error('Too late')) })).toEqual({
                ok: false,
                error: { code: 'cancelled', message: 'The run was stopped' }
            });
        });

        test("shows what another window wrote to this computer's storage and to a setting", async () => {
            const world = await open({});
            const { api, createElement: h } = world;
            const Values = () => {
                const [count] = api.useStorage('count', 0, 'computer');
                // Undefined until a person or another window sets it, with no default of a schema.
                const mode: string | undefined = api.useSetting<string>('mode');

                return h('p', null, `count ${count} mode ${mode ?? 'none'}`);
            };
            const screen = await world.render(Values);

            await world.fromOtherWindow({ storage: 'count', value: 3 });
            await world.fromOtherWindow({ setting: 'mode', value: 'dark' });
            await screen.until(() => screen.text() === 'count 3 mode dark');
        });

        test('ends a stream whose signal was aborted before it started with cancelled alone', async () => {
            const { api } = await open({ 'agents.run': 'Answers' }, { stream: ['First', 'Second'] });
            const read = async (signal?: AbortSignal): Promise<string[]> => {
                const pieces: string[] = [];

                for await (const piece of api.agents.stream({ prompt: 'Hi', ...(signal === undefined ? {} : { signal }) })) {
                    pieces.push(piece.ok ? piece.value.text : piece.error.code);
                }

                return pieces;
            };

            expect(await read(AbortSignal.abort())).toEqual(['cancelled']);
            expect(await read()).toEqual(['First', 'Second']);
        });

        test('ends a stream that fails after some pieces with that failure', async () => {
            const { api } = await open({ 'agents.run': 'Answers' }, { stream: ['First', 'Second'], streamEnd: { fails: 'Broke' } });
            const pieces: string[] = [];

            for await (const piece of api.agents.stream({ prompt: 'Hi' })) {
                pieces.push(piece.ok ? piece.value.text : `${piece.error.code}: ${piece.error.message}`);
            }

            expect(pieces).toEqual(['First', 'Second', 'failed: Broke']);
        });

        test('stops the run of a stream aborted after its first piece, which then ends with cancelled', async () => {
            const world = await open({ 'agents.run': 'Answers' }, { stream: ['First'], streamEnd: 'waits' });
            const controller = new AbortController();
            const pieces: string[] = [];

            for await (const piece of world.api.agents.stream({ prompt: 'Hi', signal: controller.signal })) {
                pieces.push(piece.ok ? piece.value.text : piece.error.code);
                controller.abort();
            }

            expect(pieces).toEqual(['First', 'cancelled']);
            expect(world.streamStopped()).toBe(true);
        });

        test('stops the run of a stream aborted while it starts, which then ends with cancelled and nothing of what came late', async () => {
            const world = await open({ 'agents.run': 'Answers' }, { stream: ['Late'], streamStart: 'held' });
            const controller = new AbortController();
            const reading = (async () => {
                const pieces: string[] = [];

                for await (const piece of world.api.agents.stream({ prompt: 'Hi', signal: controller.signal })) {
                    pieces.push(piece.ok ? piece.value.text : piece.error.code);
                }

                return pieces;
            })();

            await world.streamAsked();
            controller.abort();
            world.letStreamStart();

            expect(await reading).toEqual(['cancelled']);
            expect(world.streamStopped()).toBe(true);
        });

        test('answers failed for any throw of server/, and not-found for a name it only inherits', async () => {
            const world = await open(
                {},
                {
                    server: {
                        breaks: () => {
                            throw new TypeError('On purpose');
                        }
                    }
                }
            );
            type Probe = { breaks(): Promise<void>; toString(): Promise<string> };
            const held: { server?: Client.ServerClient<Probe> } = {};

            await world.render(() => {
                held.server = world.api.useServer<Probe>();

                return null;
            });

            const server = held.server as Client.ServerClient<Probe>;

            expect(await server.breaks()).toStrictEqual({ ok: false, error: { code: 'failed', message: 'On purpose' } });
            expect(await server.toString()).toStrictEqual({ ok: false, error: { code: 'not-found', message: 'No method toString' } });
        });

        test('calls server/ outside a component with getServer, answering as useServer does', async () => {
            const world = await open(
                {},
                {
                    server: {
                        greet: (name: string) => `Hello ${name}`,
                        breaks: () => {
                            throw new Error('On purpose');
                        }
                    }
                }
            );
            const server = world.api.getServer<{ greet(name: string): Promise<string>; breaks(): Promise<void> }>();

            expect(await server.greet('Bas')).toStrictEqual({ ok: true, value: 'Hello Bas' });
            expect(await server.breaks()).toStrictEqual({ ok: false, error: { code: 'failed', message: 'On purpose' } });
        });

        test('reads its initial value for a key deleted with undefined, here or by server/, also after the connection comes back', async () => {
            const world = await open({});
            const { api, createElement: h } = world;
            const Count = () => {
                const [count, setCount] = api.useStorage<number | undefined>('count', 0, 'machine');

                return h('button', { type: 'button', onClick: () => setCount(count === 1 ? undefined : 1) }, `count ${count}`);
            };
            const screen = await world.render(Count);

            await screen.click('count 0');
            await screen.until(() => screen.text() === 'count 1');
            await screen.click('count 1');
            await screen.until(() => screen.text() === 'count 0');
            await screen.click('count 0');
            await screen.until(() => screen.text() === 'count 1');
            await world.fromServer({ storage: 'count' });
            await world.reconnect();
            await screen.until(() => screen.text() === 'count 0');
        });

        test('opens a canvas it makes, so the note it makes next lands there', async () => {
            const world = await open({ ...ALL, 'views.write': 'Makes' });
            const { api, createElement: h } = world;
            const made = await api.views.createCanvas('Next');

            if (!made.ok) {
                throw new Error(made.error.message);
            }

            const note = await api.canvas.createNote({ text: 'Hi' });

            if (!note.ok) {
                throw new Error(note.error.message);
            }

            const Where = () => h('p', null, `${api.useActiveView()?.id} ${api.useNode(note.value).viewId}`);
            const screen = await world.render(Where);

            expect(screen.text()).toBe(`${made.value.id} ${made.value.id}`);
        });

        test('makes a note the size and title of a note, centered beside its node on the grid, and selects it', async () => {
            const world = await open(ALL);
            const { api, createElement: h } = world;
            const note = await api.canvas.createNote({ text: 'Hi', near: [REF] });

            if (!note.ok) {
                throw new Error(note.error.message);
            }

            const Made = () => {
                const { title, bounds } = api.useNode(note.value);
                const selected = api.useSelection().map((node) => node.id);

                return h('p', null, JSON.stringify({ title, bounds, selected }));
            };
            const screen = await world.render(Made);

            expect(JSON.parse(screen.text())).toEqual({ title: 'Note', bounds: { x: 400, y: -16, width: 320, height: 240 }, selected: [note.value.id] });
        });

        test('groups only nodes of the canvas in front in the frame a person would draw, and selects the group', async () => {
            const world = await open(ALL, { nodes: [{ id: 'far-1', kind: 'terminal', title: 'Far', text: '', view: 'view-2' }] });
            const { api, createElement: h } = world;
            const group = await api.canvas.group([REF, { id: 'far-1' }]);

            if (!group.ok) {
                throw new Error(group.error.message);
            }

            const Made = () => {
                const { kind, bounds } = api.useNode(group.value);
                const selected = api.useSelection().map((node) => node.id);

                return h('p', null, JSON.stringify({ kind, bounds, selected }));
            };
            const screen = await world.render(Made);

            expect(JSON.parse(screen.text())).toEqual({ kind: 'group', bounds: { x: -32, y: -72, width: 384, height: 304 }, selected: [group.value.id] });
            await act(async () => {
                expect(await api.canvas.group([{ id: 'far-1' }])).toStrictEqual({
                    ok: false,
                    error: { code: 'refused', message: 'These nodes make no group on the canvas in front' }
                });
            });
            expect(JSON.parse(screen.text()).selected).toEqual([group.value.id]);
        });

        test('draws no line from a node to itself, and both ways between two agents', async () => {
            const world = await open(ALL, {
                nodes: [
                    { id: 'shell-1', kind: 'terminal', title: 'Shell', text: '' },
                    { id: 'chat-1', kind: 'chat', title: 'Chat', text: '' }
                ]
            });

            world.api.canvas.link(REF, REF);
            world.api.canvas.link({ id: 'shell-1' }, { id: 'chat-1' });

            expect(world.links()).toEqual([
                { from: 'shell-1', to: 'chat-1' },
                { from: 'chat-1', to: 'shell-1' }
            ]);
        });

        test('removes only what is on the canvas in front, and leaves nothing selected', async () => {
            const world = await open(ALL, { nodes: [{ id: 'shell-1', kind: 'terminal', title: 'Shell', text: '' }] });
            const { api, createElement: h } = world;

            world.select(['note-1', 'shell-1']);

            expect(await api.canvas.remove([REF])).toStrictEqual({ ok: true, value: undefined });

            const Selected = () => h('p', null, `selected ${api.useSelection().length}`);
            const screen = await world.render(Selected);

            expect(screen.text()).toBe('selected 0');
            expect(world.nodes()).toEqual(['shell-1']);
        });

        test('reads a node of another canvas as unknown', async () => {
            const world = await open({}, { nodes: [{ id: 'far-1', kind: 'terminal', title: 'Far', text: '', view: 'view-2' }] });
            const { api, createElement: h } = world;
            const Far = () => h('p', null, api.useNode({ id: 'far-1' }).kind);
            const screen = await world.render(Far);

            expect(screen.text()).toBe('unknown');
        });

        test('reads the agent of a chat and of a terminal its CLI runs in, and none of a plain terminal', async () => {
            const world = await open(
                { 'agents.status': 'Shows' },
                {
                    nodes: [
                        { id: 'chat-1', kind: 'chat', title: 'Chat', text: '', agent: { provider: 'codex', doing: 'turn' } },
                        { id: 'shell-1', kind: 'terminal', title: 'Agent', text: '', agent: { provider: 'claude', doing: 'snoozed' } },
                        { id: 'shell-2', kind: 'terminal', title: 'Shell', text: '' },
                        { id: 'chat-2', kind: 'chat', title: 'Quiet', text: '' }
                    ]
                }
            );
            const { api, createElement: h } = world;
            const line = (id: string): string => {
                const agent = api.useAgent({ id });

                return agent === null ? `${id} none` : `${id} ${agent.provider} ${agent.status} ${agent.activity} ${agent.snoozed}`;
            };
            const Agents = () => h('p', null, ['chat-1', 'shell-1', 'shell-2', 'chat-2'].map(line).join(', '));
            const screen = await world.render(Agents);

            await screen.until(() => screen.text().includes('chat-1 codex'));

            // A chat that has not said which CLI it runs on yet names none.
            expect(screen.text()).toBe('chat-1 codex running turn false, shell-1 claude needsYou null true, shell-2 none, chat-2 null idle null false');
        });

        test('reads the sub-agents a chat has at work, with the node of a task it gave', async () => {
            const world = await open(
                { 'agents.status': 'Shows' },
                {
                    nodes: [
                        {
                            id: 'chat-1',
                            kind: 'chat',
                            title: 'Chat',
                            text: '',
                            agent: { provider: 'claude', doing: 'turn', subagents: [{ node: 'chat-2' }, {}] }
                        },
                        { id: 'chat-2', kind: 'chat', title: 'Child', text: '', agent: { provider: 'claude', doing: 'turn' } }
                    ]
                }
            );
            const { api, createElement: h } = world;
            const Kids = () =>
                h(
                    'p',
                    null,
                    api
                        .useSubagents({ id: 'chat-1' })
                        .map((kid) => `${kid.status} ${kid.node?.id ?? 'none'}`)
                        .join(', ')
                );
            const screen = await world.render(Kids);

            await screen.until(() => screen.text() !== '');

            expect(screen.text()).toBe('running chat-2, running none');
        });

        test("reads a node's agent and a chat's status only with agents.status, in a hook, a slot's context, a run and an event alike", async () => {
            const seed: WorldSeed = { nodes: [{ id: 'chat-1', kind: 'chat', title: 'Chat', text: '', agent: { provider: 'codex', doing: 'turn' } }] };
            const agentsOf = (nodes: readonly Client.NodeInfo[]): string => nodes.map((node) => `${node.id} ${node.agent?.status ?? 'none'}`).join(', ');

            for (const [permissions, agent] of [
                [{ 'chats.read': 'Reads' }, 'none'],
                [{ 'chats.read': 'Reads', 'agents.status': 'Shows' }, 'running']
            ] as const) {
                const world = await open(permissions, seed);
                const { api, createElement: h } = world;
                const told: string[] = [];

                api.defineAction({
                    id: 'probe',
                    title: 'Probe',
                    slots: {
                        nodeHeader: ({ node }) => {
                            told.push(`slot ${agentsOf([node])}`);

                            return true;
                        }
                    },
                    run: ({ node }) => void told.push(`run ${agentsOf([node])}`)
                });
                api.onEvent('selection.changed', ({ nodes }) => void told.push(`event ${agentsOf(nodes)}`));

                // Once the chat it reads with `chats.read` is there, its agent would be there to read too.
                const Nodes = () => {
                    const chat = api.useChat({ id: 'chat-1' });

                    return h(
                        'p',
                        null,
                        `${chat === null ? 'unknown' : (chat.status ?? 'none')} | ${agentsOf(api.useNodes())} | ${agentsOf([api.useNode({ id: 'chat-1' })])}`
                    );
                };
                const screen = await world.render(Nodes);

                await screen.until(() => !screen.text().startsWith('unknown'));
                await screen.until(() => screen.text().endsWith(`chat-1 ${agent}`));

                expect({ permissions, shows: screen.text() }).toEqual({ permissions, shows: `${agent} | note-1 none, chat-1 ${agent} | chat-1 ${agent}` });

                told.length = 0;
                world.slot('probe', 'nodeHeader', { node: { id: 'chat-1' } });
                await world.run('probe', 'nodeHeader', { node: { id: 'chat-1' } });
                world.select(['chat-1']);
                await screen.until(() => told.some((line) => line.startsWith('event')));

                expect({ permissions, told: [...new Set(told)] }).toEqual({
                    permissions,
                    told: [`slot chat-1 ${agent}`, `run chat-1 ${agent}`, `event chat-1 ${agent}`]
                });
            }
        });

        test('hears agent.status only with agents.status and chat.turnFinished only with chats.read, and a module without them still loads', async () => {
            const seed: WorldSeed = { nodes: [{ id: 'chat-1', kind: 'chat', title: 'Chat', text: '', agent: { provider: 'codex', doing: 'turn' } }] };

            for (const [permissions, heard] of [
                [{}, []],
                [{ 'agents.status': 'Shows' }, ['agent.status chat-1 idle']],
                [{ 'chats.read': 'Reads' }, ['chat.turnFinished chat-1']],
                [{ 'agents.status': 'Shows', 'chats.read': 'Reads' }, ['agent.status chat-1 idle', 'chat.turnFinished chat-1']]
            ] as const) {
                const world = await open(permissions, seed);
                const told: string[] = [];
                const stops = [
                    world.api.onEvent('agent.status', ({ node, status }) => void told.push(`agent.status ${node.id} ${status}`)),
                    world.api.onEvent('chat.turnFinished', ({ chat }) => void told.push(`chat.turnFinished ${chat.id}`))
                ];

                await world.finishTurn('chat-1');
                stops.forEach((stop) => stop());

                expect({ permissions, told }).toEqual({ permissions, told: [...heard] });
            }
        });

        test('opens a file of the project, and none outside the project folder', async () => {
            const { api } = await open({});

            expect(await api.files.open('notes.md')).toStrictEqual({ ok: true, value: undefined });

            for (const path of ['/elsewhere/notes.md', '../notes.md']) {
                expect(await api.files.open(path)).toStrictEqual({
                    ok: false,
                    error: { code: 'outside-project', message: `${path} is outside the project folder` }
                });
            }
        });

        test('reads a node a collapsed group hides as hidden, and its color by its accent and as it is drawn', async () => {
            const world = await open(
                {},
                {
                    nodes: [
                        { id: 'chat-1', kind: 'chat', title: 'Chat', text: '', color: 'blue' },
                        { id: 'shell-1', kind: 'terminal', title: 'Shell', text: '', hidden: true }
                    ]
                }
            );
            const { api, createElement: h } = world;
            const Nodes = () => {
                const chat = api.useNode({ id: 'chat-1' });
                const shell = api.useNode({ id: 'shell-1' });

                return h('p', null, `${chat.color} ${chat.hidden} ${shell.color} ${shell.hidden}`);
            };
            const screen = await world.render(Nodes);

            expect(screen.text()).toBe('blue false null true');
            expect(api.nodeColorValue('blue')).toBe(NODE_ACCENT_COLORS.blue);
            expect(() => api.nodeColorValue('plaid' as Client.NodeColor)).toThrow(TypeError);
        });

        test('reads what is on screen of the canvas, and whether a node is in view', async () => {
            const world = await open(
                {},
                {
                    nodes: [{ id: 'far-1', kind: 'terminal', title: 'Far', text: '', at: { x: 4000, y: 4000 } }],
                    visible: { x: 0, y: 0, width: 1280, height: 800 }
                }
            );
            const { api, createElement: h } = world;
            const View = () => {
                const area = api.useCanvasView((view) => `${view.visible.width}x${view.visible.height} ${view.zoom} ${view.gesture}`);

                return h('p', null, `${area} ${api.useInView({ id: 'note-1' })} ${api.useInView({ id: 'far-1' })}`);
            };
            const screen = await world.render(View);

            expect(screen.text()).toBe('1280x800 1 none true false');
        });

        test('takes extensions without the dot wherever it takes them, and throws for one written with it', async () => {
            const world = await open({ 'files.read': 'Finds' });
            const { api } = world;
            const lazy = async () => ({ default: () => null });
            const dotted = 'takes extensions without the dot, such as ts or md';

            expect(() => api.defineFileViewer({ id: 'board', title: 'Board', extensions: ['.board'], component: lazy })).toThrow(dotted);
            expect(() => api.defineDiffViewer({ id: 'board', title: 'Board', extensions: ['.board'], component: lazy })).toThrow(dotted);
            expect(() => api.defineFileIcon({ extensions: ['.board'], path: 'assets/board.svg' })).toThrow(dotted);
            await expect(api.files.find({ extensions: ['.md'] })).rejects.toThrow(dotted);
            expect(() => api.host.pickFile({ extensions: ['.md'] })).toThrow(dotted);
            expect(() => api.defineFileViewer({ id: 'board', title: 'Board', extensions: ['board'], component: lazy })).not.toThrow();
        });

        test('hands the keyboard to a view it names, and refuses a canvas overlay in a space it does not know', async () => {
            const world = await open({});

            world.api.views.focus({ id: SEED.view.id });

            expect(world.focused()).toEqual([SEED.view.id]);
            expect(() => world.api.defineCanvasOverlay({ id: 'odd', component: async () => ({ default: () => null }), space: 'paper' as 'canvas' })).toThrow(
                TypeError
            );
            expect(() => world.api.defineCanvasOverlay({ id: 'per-node', component: async () => ({ default: () => null }), space: 'node' })).not.toThrow();
        });

        test('tells a widget beside a view of its own which view it is, and where the composer lies', async () => {
            const world = await open({}, { proposed: ['viewAccessory'] });

            world.api.defineAction({
                id: 'beside',
                title: 'Beside',
                slots: { viewAccessory: (context) => ({ title: `${context.target.kind} ${context.composer?.top ?? 'none'}` }) },
                run: () => undefined
            });

            expect(world.slot('beside', 'viewAccessory', { target: { id: 'c', kind: 'chat' }, composer: { top: 4, right: 20, width: 400 } })).toBe('chat 4');
            expect(world.slot('beside', 'viewAccessory', { target: { id: 't', kind: 'terminal' }, composer: null })).toBe('terminal none');
        });

        test('puts nothing beside a view of its own without viewAccessory named as proposed', async () => {
            const world = await open({});
            const refused = 'The viewAccessory slot is still proposed; name viewAccessory under proposed in manifest.json';

            expect(() => world.api.defineAction({ id: 'beside', title: 'Beside', slots: { viewAccessory: true }, run: () => undefined })).toThrow(refused);
            expect(() => world.api.defineWidget({ id: 'beside', slots: { viewAccessory: true }, component: async () => ({ default: () => null }) })).toThrow(
                refused
            );
        });

        test('keeps a value on this computer outside a component, which useStorage reads and a watch hears change', async () => {
            const world = await open({});
            const { api, createElement: h } = world;
            let heard = 0;
            const stop = api.storage.computer.watch('count', () => {
                heard += 1;
            });

            expect(await api.storage.computer.get('count')).toStrictEqual({ ok: true, value: undefined });
            expect(await api.storage.computer.set('count', 2)).toStrictEqual({ ok: true, value: undefined });
            expect(await api.storage.computer.get('count')).toStrictEqual({ ok: true, value: 2 });

            const Count = () => h('p', null, `count ${api.useStorage('count', 0, 'computer')[0]}`);
            const screen = await world.render(Count);

            expect(screen.text()).toBe('count 2');

            await world.fromOtherWindow({ storage: 'count', value: 3 });
            await screen.until(() => screen.text() === 'count 3');
            await act(async () => {
                expect(await api.storage.computer.delete('count')).toStrictEqual({ ok: true, value: undefined });
            });
            expect(screen.text()).toBe('count 0');
            stop();
            await act(async () => {
                await api.storage.computer.set('count', 4);
            });

            expect(screen.text()).toBe('count 4');
            expect(heard).toBe(3);
            expect(await api.storage.computer.get('count')).toStrictEqual({ ok: true, value: 4 });
        });

        test('keeps a value on the machine and for the project outside a component, which useStorage reads and a watch hears change', async () => {
            const world = await open({});
            const { api, createElement: h } = world;
            const heard: string[] = [];
            const stopMachine = api.storage.machine.watch('count', () => void heard.push('machine'));
            const stopProject = api.storage.project.watch('count', () => void heard.push('project'));

            expect(await api.storage.machine.get('count')).toStrictEqual({ ok: true, value: undefined });
            expect(await api.storage.machine.set('count', 2)).toStrictEqual({ ok: true, value: undefined });
            expect(await api.storage.project.set('count', 5)).toStrictEqual({ ok: true, value: undefined });
            expect(await api.storage.machine.get('count')).toStrictEqual({ ok: true, value: 2 });
            expect(await api.storage.project.get('count')).toStrictEqual({ ok: true, value: 5 });

            const Counts = () => h('p', null, `machine ${api.useStorage('count', 0, 'machine')[0]} project ${api.useStorage('count', 0, 'project')[0]}`);
            const screen = await world.render(Counts);

            await screen.until(() => screen.text() === 'machine 2 project 5');
            await world.fromServer({ storage: 'count', value: 3 });
            await screen.until(() => screen.text() === 'machine 3 project 5');
            await act(async () => {
                expect(await api.storage.machine.delete('count')).toStrictEqual({ ok: true, value: undefined });
                expect(await api.storage.project.delete('count')).toStrictEqual({ ok: true, value: undefined });
            });
            await screen.until(() => screen.text() === 'machine 0 project 0');
            stopMachine();
            stopProject();
            await act(async () => {
                await api.storage.machine.set('count', 4);
            });
            await screen.until(() => screen.text() === 'machine 4 project 0');

            expect(heard.toSorted()).toEqual(['machine', 'machine', 'machine', 'project', 'project']);
            expect(await api.storage.project.get('count')).toStrictEqual({ ok: true, value: undefined });
        });

        test('unwraps an answer to its value, and a refusal to a throw that keeps its code', async () => {
            const { api } = await open({});
            const refused = await api.agents.run({ prompt: 'Hi' });

            expect(api.unwrap(await api.storage.computer.set('count', 5))).toBeUndefined();
            expect(api.unwrap(await api.storage.computer.get('count'))).toBe(5);
            expect(() => api.unwrap(refused)).toThrow(`${NAME} did not ask for the permission agents.run in its manifest`);
            expect(() => api.unwrap(refused)).toThrow(expect.objectContaining({ code: 'permission-denied' }));
        });

        test('keeps the settings page of an extension Ruimte does not ship under Extensions, also when it asks for a section', async () => {
            const world = await open({});

            world.api.defineExtensionSettings({
                component: async () => ({ default: () => null }),
                section: { group: 'workspace', after: 'views', label: 'section.label', description: 'section.description' }
            });

            expect(world.settingsSections()).toEqual([]);
            expect(() =>
                world.api.defineExtensionSettings({
                    component: async () => ({ default: () => null }),
                    section: { group: 'elsewhere' as 'ai', label: 'a', description: 'b' }
                })
            ).toThrow(TypeError);
        });

        test('gives the settings page of an extension tabs of fields and of its own component, and refuses tabs that do not hold together', async () => {
            const world = await open({});
            const { api } = world;
            const field = (key: string, label: string) => ({ key, type: 'boolean' as const, label, default: false });

            expect(() => api.defineExtensionSettings({ tabs: [] })).toThrow(TypeError);
            expect(() =>
                api.defineExtensionSettings({
                    tabs: [
                        { id: 'one', label: 'One', fields: [field('a', 'A')] },
                        { id: 'one', label: 'Again', fields: [field('b', 'B')] }
                    ]
                })
            ).toThrow('the tab one is there twice');
            expect(() =>
                api.defineExtensionSettings({
                    tabs: [{ id: 'both', label: 'Both', fields: [field('a', 'A')], component: async () => ({ default: () => null }) } as never]
                })
            ).toThrow('the tab both holds one of fields, groups and component');
            expect(world.settingsTabs()).toEqual([]);

            api.defineExtensionSettings({
                tabs: [
                    { id: 'general', label: 'General', fields: [field('mine', 'Only mine')] },
                    { id: 'order', label: 'Order', groups: [{ title: 'Sort', fields: [field('newest', 'Newest first')] }] },
                    { id: 'account', label: 'Account', component: async () => ({ default: () => null }) }
                ]
            });

            expect(world.settingsTabs()).toEqual([
                { label: 'General', fields: ['Only mine'] },
                { label: 'Order', fields: ['Newest first'] },
                { label: 'Account', fields: [] }
            ]);
            // A tab is no section of the navigation, which stays for the extensions Ruimte ships.
            expect(world.settingsSections()).toEqual([]);
        });

        test("puts a section in a project's settings, also as an extension a person installed, whose field a surface reads for the project in front", async () => {
            const world = await open(PROJECT_SECTION, { provides: { projectSettings: ['probe'] }, provenance: 'installed' });
            const { api, createElement: h } = world;

            api.defineProjectSettings({
                id: 'probe',
                title: 'Probe',
                fields: [
                    {
                        key: 'service',
                        type: 'select',
                        label: 'Service',
                        default: 'web',
                        options: [
                            { value: 'web', label: 'Web' },
                            { value: 'db', label: 'Database' }
                        ]
                    }
                ]
            });

            const Service = () => {
                const project = api.useProject();

                return h('p', null, `${project.id} ${project.name}: service ${api.useProjectSetting<string>('service')}`);
            };
            const screen = await world.render(Service);

            expect(world.projectSettings()).toEqual(['Probe']);
            expect(screen.text()).toBe(`${SEED.project.id} ${SEED.project.name}: service web`);

            await world.chooseProjectSetting('service', 'db');
            await screen.until(() => screen.text() === `${SEED.project.id} ${SEED.project.name}: service db`);
        });

        test("puts no section in a project's settings without projectSettings.provide and the section listed", async () => {
            const section = { id: 'probe', fields: [] };
            const listed = { provides: { projectSettings: ['probe'] } };
            const unlisted = { provides: { projectSettings: ['other'] } };

            for (const [permissions, seed, refused] of [
                [{}, listed, `${NAME} did not ask for the permission projectSettings.provide in its manifest`],
                [PROJECT_SECTION, unlisted, 'defineProjectSettings got probe, which manifest.json does not list under provides.projectSettings']
            ] as const) {
                const world = await open(permissions, seed);

                expect(() => world.api.defineProjectSettings(section)).toThrow(refused);
                expect(world.projectSettings()).toEqual([]);
            }
        });

        test('does not load with a proposed part as an extension a person installed', async () => {
            await expect(open(LANGUAGES, { proposed: ['languages'], provides: { languages: ['probe'] }, provenance: 'installed' })).rejects.toThrow(
                'This extension uses a part of Ruimte that is not final yet (languages). It works while its author develops it, and an installed extension cannot use it.'
            );
        });

        test('covers the files of a language of its own by extension and by name, and refuses a grammar outside its pack', async () => {
            const world = await open(LANGUAGES, { proposed: ['languages'], provides: { languages: ['probe', 'other', 'Other'] } });
            const probe = { id: 'probe', name: 'Probe', extensions: ['probe'], filenames: ['Probefile'], grammar: 'assets/probe.tmLanguage.json' };

            world.api.defineLanguage(probe);

            expect(world.languageOf(`${SEED.project.folder}/rules.PROBE`)).toBe('probe');
            expect(world.languageOf(`${SEED.project.folder}/sub/Probefile`)).toBe('probe');
            expect(world.languageOf(`${SEED.project.folder}/notes.md`)).toBeNull();
            expect(() => world.api.defineLanguage({ ...probe, id: 'other', grammar: '../other.json' })).toThrow(TypeError);
            expect(() => world.api.defineLanguage({ ...probe, id: 'Other' })).toThrow(TypeError);
            expect(() => world.api.defineLanguage({ ...probe, id: 'other', extensions: [], filenames: [] })).toThrow(TypeError);
        });

        test('covers no file with a language without languages.provide, the part named as proposed and the language listed', async () => {
            const probe = { id: 'probe', name: 'Probe', extensions: ['probe'], grammar: 'assets/probe.tmLanguage.json' };
            const listed = { proposed: ['languages'], provides: { languages: ['probe'] } };

            for (const [permissions, seed, refused] of [
                [{}, listed, `${NAME} did not ask for the permission languages.provide in its manifest`],
                [LANGUAGES, { provides: listed.provides }, 'defineLanguage is still proposed; name languages under proposed in manifest.json'],
                [LANGUAGES, { proposed: listed.proposed }, 'defineLanguage got probe, which manifest.json does not list under provides.languages']
            ] as const) {
                const world = await open(permissions, seed);

                expect(() => world.api.defineLanguage(probe)).toThrow(refused);
                expect(world.languageOf(`${SEED.project.folder}/rules.probe`)).toBeNull();
            }
        });

        test('marks lines in the margin of an open file, told only which file, and is asked again after it says they changed until the editor goes', async () => {
            const world = await open(MARKS, { proposed: ['editorDecorations'], provides: { editorDecorations: ['probe'] } });
            const told: object[] = [];
            let found: unknown[] = [
                { line: 2, kind: 'warning' },
                { line: 4, endLine: 6, kind: 'success' },
                // Left out: a line before the first, and a kind that is none of Ruimte's.
                { line: 0, kind: 'error' },
                { line: 3, kind: 'purple' }
            ];
            const decoration = world.api.defineEditorDecoration({
                id: 'probe',
                provide: (file) => {
                    told.push(file);

                    return found as Client.EditorDecoration[];
                }
            });
            // Something to wait on: both worlds settle an answer over turns of the event loop.
            const screen = await world.render(() => world.createElement('p', null, 'open'));
            const editor = await world.openEditor('src/app.ts');
            const shows = (marks: object[]) => screen.until(() => JSON.stringify(editor.marks()) === JSON.stringify(marks));

            await shows([
                { line: 2, endLine: 2, kind: 'warning' },
                { line: 4, endLine: 6, kind: 'success' }
            ]);

            found = [{ line: 9, kind: 'error' }];
            decoration.refresh();
            await shows([{ line: 9, endLine: 9, kind: 'error' }]);

            expect(told).toEqual([
                { path: `${SEED.project.folder}/src/app.ts`, name: 'app.ts', extension: 'ts' },
                { path: `${SEED.project.folder}/src/app.ts`, name: 'app.ts', extension: 'ts' }
            ]);

            await editor.close();
            decoration.refresh();

            expect(told).toHaveLength(2);
        });

        test('marks nothing in the margin without editorDecorations.provide, the part named as proposed and the decoration listed', async () => {
            const decoration = { id: 'probe', provide: (): Client.EditorDecoration[] => [{ line: 1, kind: 'info' }] };
            const listed = { proposed: ['editorDecorations'], provides: { editorDecorations: ['probe'] } };

            for (const [permissions, seed, refused] of [
                [{}, listed, `${NAME} did not ask for the permission editorDecorations.provide in its manifest`],
                [MARKS, { provides: listed.provides }, 'defineEditorDecoration is still proposed; name editorDecorations under proposed in manifest.json'],
                [MARKS, { proposed: listed.proposed }, 'defineEditorDecoration got probe, which manifest.json does not list under provides.editorDecorations']
            ] as const) {
                const world = await open(permissions, seed);

                expect(() => world.api.defineEditorDecoration(decoration)).toThrow(refused);
                expect((await world.openEditor('src/app.ts')).marks()).toEqual([]);
            }
        });

        test('hands out the rows and sections of a settings page with the components', async () => {
            const { ui } = await open({});

            expect([typeof ui.SettingsRow, typeof ui.SettingsSection]).not.toContain('undefined');
        });

        test('lists the agents the machine can start', async () => {
            const world = await open({}, { providers: [{ id: 'codex', name: 'Codex' }] });
            const { api, createElement: h } = world;
            const Providers = () =>
                h(
                    'p',
                    null,
                    api
                        .useProviders()
                        .map((provider) => `${provider.id} ${provider.name}`)
                        .join(', ')
                );
            const screen = await world.render(Providers);

            await screen.until(() => screen.text() !== '');

            expect(screen.text()).toBe('codex Codex');
        });

        test('reads a chat it started in a view of its own', async () => {
            const world = await open({ 'agents.start': 'Starts', 'chats.read': 'Reads' }, { views: [{ id: 'page', kind: 'browser', name: 'Page' }] });

            world.api.views.open({ id: 'page' });

            const started = await world.api.agents.start({ prompt: 'Hi' });

            if (!started.ok) {
                throw new Error(started.error.message);
            }

            expect(await world.api.chats.read(started.value)).toMatchObject({ ok: true });
        });

        test('keeps a view of its own as a view of a kind Ruimte does not know, as useViews reads it', async () => {
            const world = await open({});
            const { api, createElement: h } = world;

            api.defineView({ id: 'board', title: 'Board', component: async () => ({ default: () => null }) }).open();

            const Kinds = () =>
                h(
                    'p',
                    null,
                    api
                        .useViews()
                        .map((view) => `${view.name} ${view.kind}`)
                        .join(', ')
                );
            const screen = await world.render(Kinds);

            expect(screen.text()).toBe('Plan canvas, Board unknown');
        });

        test('adds a launch and changes one through the machine, which is handed what the call gave', async () => {
            const asked: unknown[] = [];
            const saved = (input: unknown) => {
                asked.push(input);

                return { id: 'web', name: 'Web' };
            };
            const world = await open({ 'launches.write': 'Adds a launch' }, { actions: { 'launch.create': saved, 'launch.edit': saved } });
            const added = { name: 'Web', kind: 'service' as const, command: 'bun dev', env: { PORT: '5173' } };
            const changed = { launch: { id: 'web' }, env: { PORT: null } };

            expect(await world.api.launches.create(added)).toEqual({ ok: true, value: { id: 'web', name: 'Web' } });
            expect(await world.api.launches.edit(changed)).toEqual({ ok: true, value: { id: 'web', name: 'Web' } });
            expect(asked).toEqual([added, changed]);
        });

        test('reads what a chat runs on and that something waits in it through the machine, which is handed the chat it named', async () => {
            const asked: unknown[] = [];
            const state = {
                id: 'chat-1',
                title: 'Import',
                provider: 'claude',
                model: 'sonnet',
                mode: 'supervised',
                working: false,
                queued: 1,
                waitsOn: 'approval' as const,
                subagents: 0,
                background: 2
            };
            const world = await open(
                { 'chats.read': 'Reads' },
                {
                    actions: {
                        'chat.inspect': (input) => {
                            asked.push(input);

                            return state;
                        }
                    }
                }
            );

            expect(await world.api.chats.inspect({ chat: { id: 'chat-1' } })).toEqual({ ok: true, value: state });
            expect(asked).toEqual([{ chat: { id: 'chat-1' } }]);
        });

        test('answers a screenshot of a machine that names where the picture is instead of the picture as unavailable', async () => {
            const world = await open(
                { 'devices.read': 'Takes screenshots' },
                { actions: { 'device.screenshot': () => ({ node: { id: 'device-1' }, path: '/tmp/shot.png', width: 390, height: 844 }) } }
            );
            const shot = await world.api.devices.screenshot({ node: { id: 'device-1' } });

            expect(shot.ok ? null : shot.error.code).toBe('unavailable');
        });

        test('tells a watch of a folder that a file under it changed, until it stops', async () => {
            const world = await open({ 'files.read': 'Reads' });
            let heard = 0;
            const watch = await world.api.files.watch('notes', () => {
                heard += 1;
            });

            if (!watch.ok) {
                throw new Error(watch.error.message);
            }

            await world.fileChanged('notes/today.md');
            await world.fileChanged('other.md');
            watch.value();
            await world.fileChanged('notes/today.md');

            expect(heard).toBe(1);
        });

        test('saves and picks no file where no dialog can, and throws for a name that is a path', async () => {
            const world = await open({});
            const file = { name: 'report.bin', bytes: new Uint8Array([1, 2]), mime: 'application/octet-stream' };

            expect(await world.api.host.saveFile(file)).toStrictEqual({
                ok: false,
                error: { code: 'unavailable', message: 'Saving a file needs the desktop app' }
            });
            expect(await world.api.host.pickFile({ extensions: ['bin'] })).toStrictEqual({
                ok: false,
                error: { code: 'unavailable', message: 'Picking a file needs the desktop app' }
            });
            expect(() => world.api.host.saveFile({ ...file, name: 'out/report.bin' })).toThrow(TypeError);
            expect(() => world.api.host.saveFile({ ...file, mime: 'binary' })).toThrow(TypeError);
            expect(() => world.api.host.pickFile({ extensions: ['.bin'] })).toThrow(TypeError);
            expect(world.saved()).toEqual([]);
        });

        test('copies text, and every format of a rich copy as one entry', async () => {
            const world = await open({});
            const png = pngOf(3, 2);

            expect(await world.api.host.copy('Plain')).toStrictEqual({ ok: true, value: undefined });
            expect(await world.api.host.copy({ text: 'Report', html: '<p>Report</p>', png })).toStrictEqual({ ok: true, value: undefined });
            expect(await world.copied()).toEqual([{ text: 'Report', html: '<p>Report</p>', png }]);
        });

        test('answers refused when the clipboard will not take a copy, and unavailable when it holds no such format', async () => {
            const refusing = await open({}, { clipboard: 'refused' });

            expect(await refusing.api.host.copy({ text: 'Hi' })).toMatchObject({ ok: false, error: { code: 'refused' } });
            expect(await refusing.copied()).toEqual([]);

            const lacking = await open({}, { clipboard: 'unavailable' });

            expect(await lacking.api.host.copy({ png: pngOf(1, 1) })).toMatchObject({ ok: false, error: { code: 'unavailable' } });
            expect(await lacking.api.host.copy({ text: 'Hi', svg: '<svg/>' } as Client.ClipboardContent)).toStrictEqual({
                ok: false,
                error: { code: 'unavailable', message: 'This Ruimte cannot copy svg' }
            });
        });

        test('holds a rich copy to 32 megapixels and throws for what is no PNG or no content', async () => {
            const world = await open({});

            expect(await world.api.host.copy({ png: pngOf(8000, 4001) })).toStrictEqual({
                ok: false,
                error: { code: 'limit', message: 'The png to copy is 8000 by 4001, more than 32000000 pixels' }
            });
            expect(() => world.api.host.copy({})).toThrow(TypeError);
            expect(() => world.api.host.copy({ png: new Uint8Array([1, 2, 3]) })).toThrow(TypeError);
            expect(await world.copied()).toEqual([]);
        });

        test('saves bytes where the person points the dialog, and picks a file back as it was', async () => {
            const bytes = new Uint8Array([0, 255, 0x25, 0x50, 0x44, 0x46, 10, 13]);
            const world = await open(
                {},
                { dialogs: { save: '/Users/someone/report.pdf', pick: { name: 'report.pdf', path: '/Users/someone/report.pdf', bytes } } }
            );

            expect(await world.api.host.saveFile({ name: 'report.pdf', bytes, mime: 'application/pdf' })).toStrictEqual({
                ok: true,
                value: '/Users/someone/report.pdf'
            });
            expect(world.saved()).toEqual([{ path: '/Users/someone/report.pdf', bytes }]);

            const picked = await world.api.host.pickFile({ extensions: ['pdf'] });

            expect(picked).toStrictEqual({ ok: true, value: { name: 'report.pdf', path: '/Users/someone/report.pdf', bytes } });
        });

        test('answers null and saves nothing when the person cancels a dialog', async () => {
            const world = await open({}, { dialogs: { save: null, pick: null } });

            expect(await world.api.host.saveFile({ name: 'report.pdf', bytes: new Uint8Array([1]), mime: 'application/pdf' })).toStrictEqual({
                ok: true,
                value: null
            });
            expect(await world.api.host.pickFile()).toStrictEqual({ ok: true, value: null });
            expect(world.saved()).toEqual([]);
        });

        test('keeps one toast from the start of busy work to its first outcome', async () => {
            const { api, toasts } = await open({});

            const answer = await api.host.busy({ title: 'Exporting…', toast: true }, async (signal, toast) => {
                expect(signal.aborted).toBe(false);
                expect(toasts()).toEqual([{ title: 'Exporting…', state: 'busy', text: null, reveal: false }]);
                toast?.done('Saved next to the file');
                toast?.fail('Too late');

                return 7;
            });

            expect(answer).toBe(7);
            expect(toasts()).toEqual([{ title: 'Exporting…', state: 'done', text: 'Saved next to the file', reveal: false }]);

            await api.host.busy({ title: 'Again', toast: true }, (_signal, toast) => {
                toast?.fail('The export failed');
                toast?.done('Too late');
            });

            expect(toasts()[1]).toEqual({ title: 'Again', state: 'failed', text: 'The export failed', reveal: false });
        });

        test('takes a toast without an outcome away when the work ends or throws, and says nothing after it', async () => {
            const { api, toasts } = await open({});
            let kept: Client.BusyToast | undefined;

            await api.host.busy({ title: 'Forgets', toast: true }, (_signal, toast) => {
                kept = toast;
            });
            kept?.done('Too late');

            const broken = api.host.busy({ title: 'Throws', toast: true }, () => {
                throw new Error('No paper');
            });

            await expect(broken).rejects.toThrow('No paper');
            expect(toasts()).toEqual([
                { title: 'Forgets', state: 'closed', text: null, reveal: false },
                { title: 'Throws', state: 'closed', text: null, reveal: false }
            ]);
        });

        test('shows no toast for busy work that asks for none, and hands it none', async () => {
            const { api, toasts } = await open({});
            const handed: unknown[][] = [];

            await api.host.busy({ title: 'Counting' }, (...args) => void handed.push(args));

            expect(handed.map((args) => args.length)).toEqual([1]);
            expect(toasts()).toEqual([]);
        });

        test('turns the toast into where a save went, by the name the person chose and with its button', async () => {
            const world = await open({}, { dialogs: { save: '/Users/someone/Plan B.pdf', pick: null } });
            const file = { name: 'report.pdf', bytes: new Uint8Array([1]), mime: 'application/pdf' };

            await world.api.host.busy({ title: 'Exporting…', toast: true }, async (_signal, toast) => {
                expect(await world.api.host.saveFile({ ...file, announce: toast })).toStrictEqual({ ok: true, value: '/Users/someone/Plan B.pdf' });
                toast?.done('Too late');
            });

            expect(world.toasts()).toEqual([{ title: 'Exporting…', state: 'done', text: 'Saved Plan B.pdf', reveal: true }]);
        });

        test('leaves the toast to the extension when the person cancels the save, and when it already ended', async () => {
            const canceled = await open({}, { dialogs: { save: null, pick: null } });
            const file = { name: 'report.pdf', bytes: new Uint8Array([1]), mime: 'application/pdf' };

            await canceled.api.host.busy({ title: 'Exporting…', toast: true }, async (_signal, toast) => {
                expect(await canceled.api.host.saveFile({ ...file, announce: toast })).toStrictEqual({ ok: true, value: null });
            });

            expect(canceled.toasts()).toEqual([{ title: 'Exporting…', state: 'closed', text: null, reveal: false }]);

            const ended = await open({}, { dialogs: { save: '/Users/someone/report.pdf', pick: null } });

            await ended.api.host.busy({ title: 'Exporting…', toast: true }, async (_signal, toast) => {
                toast?.fail('The export failed');
                expect(await ended.api.host.saveFile({ ...file, announce: toast })).toMatchObject({ ok: true });
            });

            expect(ended.saved()).toHaveLength(1);
            expect(ended.toasts()).toEqual([{ title: 'Exporting…', state: 'failed', text: 'The export failed', reveal: false }]);
        });

        test('lets the extension say why a save failed on the same toast', async () => {
            const { api, toasts } = await open({});

            await api.host.busy({ title: 'Exporting…', toast: true }, async (_signal, toast) => {
                const saved = await api.host.saveFile({ name: 'report.pdf', bytes: new Uint8Array([1]), mime: 'application/pdf', announce: toast });

                expect(saved).toMatchObject({ ok: false, error: { code: 'unavailable' } });
                toast?.fail('The file could not be saved');
            });

            expect(toasts()).toEqual([{ title: 'Exporting…', state: 'failed', text: 'The file could not be saved', reveal: false }]);
        });

        test('throws for a toast it did not give, before anything is saved', async () => {
            const world = await open({}, { dialogs: { save: '/Users/someone/report.pdf', pick: null } });
            const announce = { done: () => undefined, fail: () => undefined };

            expect(() => world.api.host.saveFile({ name: 'report.pdf', bytes: new Uint8Array([1]), mime: 'application/pdf', announce })).toThrow(TypeError);
            expect(world.saved()).toEqual([]);
        });

        test('renders nothing where no desktop app prints, and throws for a target or options of the wrong shape', async () => {
            const world = await open({});

            expect(await world.api.host.render({ html: '<h1>Report</h1>' }, { format: 'pdf' })).toStrictEqual({
                ok: false,
                error: { code: 'unavailable', message: 'Rendering to PDF needs the desktop app' }
            });
            expect(() => world.api.host.render({} as never, { format: 'pdf' })).toThrow(TypeError);
            expect(() => world.api.host.render({ html: '<p>Hi</p>' }, { format: 3 } as never)).toThrow(TypeError);
            expect(() => world.api.host.render({ html: '<p>Hi</p>' }, { format: 'svg', scale: 2 })).toThrow(TypeError);
            expect(() => world.api.host.render({ node: 'note-1' } as never, { format: 'png' })).toThrow(TypeError);
            expect(() => world.api.host.render({ html: '<p>Hi</p>' }, { format: 'pdf', page: { size: 'A5' } } as never)).toThrow(TypeError);
            expect(() => world.api.host.render({ component: ((props: object) => props) as never }, { format: 'pdf' })).toThrow(TypeError);
        });

        test('asks files.read to render a file, before anything else, and keeps the file inside the project', async () => {
            const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
            const without = await open({}, { printer: { pdf } });

            expect(await without.api.host.render({ file: 'notes.md' }, { format: 'pdf' })).toStrictEqual({
                ok: false,
                error: { code: 'permission-denied', message: `${NAME} did not ask for the permission files.read in its manifest` }
            });

            // A component has no Result, so one drawn without its permission fails the surface, which says why where Ruimte draws it.
            const said = await without
                .render(() => without.createElement(without.api.FileDocument, { path: 'notes.md' }))
                .then(
                    async (screen) => {
                        await screen.until(() => screen.text() !== '');

                        return screen.text();
                    },
                    (e: Error) => e.message
                );

            expect(said).toContain('did not ask for the permission files.read');

            const reading = await open({ 'files.read': 'Reads' }, { printer: { pdf } });

            expect(await reading.api.host.render({ file: '../elsewhere.md' }, { format: 'pdf' })).toMatchObject({
                ok: false,
                error: { code: 'outside-project' }
            });
        });

        test('asks context.read for a node or a view, and answers which kinds and formats it renders', async () => {
            const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
            const seed: WorldSeed = { nodes: [{ id: 'shell-1', kind: 'terminal', title: 'Shell', text: '$ ls' }] };
            // A note's markdown may show a picture of the project, so a note reads files too.
            const browser = await open({ 'context.read': 'Reads', 'files.read': 'Reads' }, seed);

            expect(await browser.api.host.render({ node: { id: SEED.node.id } }, { format: 'png' })).toStrictEqual({
                ok: false,
                error: { code: 'unavailable', message: 'Rendering to PNG needs the desktop app' }
            });

            const without = await open({}, { printer: { pdf: png } });

            expect(await without.api.host.render({ node: { id: SEED.node.id } }, { format: 'png' })).toStrictEqual({
                ok: false,
                error: { code: 'permission-denied', message: `${NAME} did not ask for the permission context.read in its manifest` }
            });

            const canvasOnly = await open({ 'context.read': 'Reads' }, { printer: { pdf: png } });

            expect(await canvasOnly.api.host.render({ node: { id: SEED.node.id } }, { format: 'png' })).toStrictEqual({
                ok: false,
                error: { code: 'permission-denied', message: `${NAME} did not ask for the permission files.read in its manifest` }
            });

            const reading = await open({ 'context.read': 'Reads', 'files.read': 'Reads' }, { ...seed, printer: { pdf: png } });
            const answers = await Promise.all([
                reading.api.host.render({ node: { id: 'shell-1' } }, { format: 'png' }),
                reading.api.host.render({ view: { id: SEED.view.id } }, { format: 'pdf' }),
                reading.api.host.render({ node: { id: SEED.node.id } }, { format: 'svg' }),
                reading.api.host.render({ html: '<p>Hi</p>' }, { format: 'svg' }),
                reading.api.host.render({ node: { id: 'gone' } }, { format: 'png' }),
                reading.api.host.render({ html: '<p>Hi</p>' }, { format: 'jpeg' } as never),
                reading.api.host.render({ view: { id: SEED.view.id } }, { format: 'html' })
            ]);

            expect(answers).toStrictEqual([
                { ok: false, error: { code: 'unavailable', message: 'A terminal cannot be rendered' } },
                { ok: false, error: { code: 'unavailable', message: 'A canvas cannot be rendered to pdf' } },
                { ok: false, error: { code: 'unavailable', message: 'A note cannot be rendered to svg' } },
                { ok: false, error: { code: 'unavailable', message: 'Only a drawing or a diagram renders to svg' } },
                { ok: false, error: { code: 'not-found', message: 'There is no node gone in this project' } },
                { ok: false, error: { code: 'unavailable', message: 'This Ruimte cannot render to jpeg' } },
                { ok: false, error: { code: 'unavailable', message: 'A canvas cannot be rendered to html' } }
            ]);
            expect(await reading.api.host.render({ node: { id: SEED.node.id } }, { format: 'png', width: 320, scale: 1 })).toStrictEqual({
                ok: true,
                value: png
            });
        });

        test('renders a canvas or some nodes of one, asking first what every node on it reads', async () => {
            const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
            const seed: WorldSeed = {
                nodes: [
                    { id: 'chat-1', kind: 'chat', title: 'Talk', text: 'Hello there' },
                    { id: 'shell-1', kind: 'terminal', title: 'Shell', text: '$ ls' }
                ],
                printer: { pdf: png }
            };
            const denied = {
                ok: false,
                error: { code: 'permission-denied', message: `${NAME} did not ask for the permission chats.read in its manifest` }
            } as const;
            const only = await open({ 'context.read': 'Reads' }, seed);

            // The note on the canvas asks files.read for the pictures it names, before the chat is asked about.
            expect(await only.api.host.render({ view: { id: SEED.view.id } }, { format: 'png' })).toStrictEqual({
                ok: false,
                error: { code: 'permission-denied', message: `${NAME} did not ask for the permission files.read in its manifest` }
            });

            const context = await open({ 'context.read': 'Reads', 'files.read': 'Reads files' }, seed);

            expect(
                await Promise.all([
                    context.api.host.render({ view: { id: SEED.view.id } }, { format: 'png' }),
                    context.api.host.render({ nodes: [{ id: 'shell-1' }, { id: 'chat-1' }] }, { format: 'png' }),
                    context.api.host.render({ nodes: [{ id: SEED.node.id }] }, { format: 'svg' }),
                    context.api.host.render({ nodes: [{ id: SEED.node.id }, { id: 'gone' }] }, { format: 'png' })
                ])
            ).toStrictEqual([
                denied,
                denied,
                {
                    ok: false,
                    error: {
                        code: 'unavailable',
                        message: 'A canvas renders to svg only while every node on it is a drawing, a diagram or a group, and this one holds a note'
                    }
                },
                { ok: false, error: { code: 'not-found', message: 'There is no node gone in this project' } }
            ]);
            // A terminal is drawn as its frame and title alone, so it asks nothing beyond the note's.
            expect(await context.api.host.render({ nodes: [{ id: SEED.node.id }, { id: 'shell-1' }] }, { format: 'png' })).toStrictEqual({
                ok: true,
                value: png
            });
            expect(() => context.api.host.render({ nodes: [] }, { format: 'png' })).toThrow(TypeError);
            expect(() => context.api.host.render({ nodes: [{ id: 'shell-1' }, { id: 'shell-1' }] }, { format: 'png' })).toThrow(TypeError);

            const reading = await open({ 'context.read': 'Reads', 'files.read': 'Reads files', 'chats.read': 'Reads chats' }, seed);

            expect(await reading.api.host.render({ view: { id: SEED.view.id } }, { format: 'png' })).toStrictEqual({ ok: true, value: png });
            expect(await reading.api.host.render({ node: { id: 'chat-1' } }, { format: 'pdf' })).toStrictEqual({ ok: true, value: png });
        });

        test('prints HTML and a component of its own to PDF, in the theme and on the page asked for', async () => {
            const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
            const world = await open({}, { printer: { pdf } });

            expect(
                await world.api.host.render(
                    { html: '<h1>Report</h1><p>All quiet.</p>' },
                    { format: 'pdf', theme: 'dark', page: { size: 'A4', orientation: 'landscape' } }
                )
            ).toStrictEqual({ ok: true, value: pdf });

            function Summary({ total }: { total: number }) {
                return world.createElement('p', null, `Total ${total}`);
            }

            expect(
                await world.api.host.render(
                    { component: async () => ({ default: Summary as never }), props: { total: 3 } },
                    { format: 'pdf', title: 'Summary' }
                )
            ).toStrictEqual({ ok: true, value: pdf });
        });

        test('draws a file of the project in a component of its own, in one side of the theme, and renders that to PDF', async () => {
            const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
            const world = await open({ 'files.read': 'Reads notes' }, { printer: { pdf }, files: { 'notes.md': '# Notes\n\nShip on Friday.' } });
            const { api, ui, createElement: h } = world;

            function Report() {
                return h(ui.ThemeScope, { theme: 'dark' }, h('h1', null, 'Weekly'), h(api.FileDocument, { path: 'notes.md' }));
            }

            const screen = await world.render(Report);

            await screen.until(() => screen.text().includes('Ship on Friday.'));
            expect(screen.text()).toContain('Weekly');
            expect(await api.host.render({ component: async () => ({ default: Report as never }) }, { format: 'pdf', title: 'Weekly' })).toStrictEqual({
                ok: true,
                value: pdf
            });
        });

        test('makes an HTML document that carries what it shows, also where no desktop app prints', async () => {
            const drawn = `<!doctype html><html data-theme="dark"><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'"></head><body><h1>Report</h1></body></html>`;
            const world = await open({}, { htmlDocument: drawn });
            const made = await world.api.host.render({ html: '<h1>Report</h1>' }, { format: 'html', theme: 'dark' });

            expect(made.ok).toBe(true);

            const text = new TextDecoder().decode(made.ok ? made.value : new Uint8Array());

            expect(text).toStartWith('<!doctype html>');
            expect(text).toContain('data-theme="dark"');
            expect(text).toContain('Content-Security-Policy');
            expect(text).toContain('Report');
            expect(await world.api.host.print({ html: '<h1>Report</h1>' })).toStrictEqual({
                ok: false,
                error: { code: 'unavailable', message: 'Printing needs the desktop app' }
            });
        });

        test('prints through the system dialog and answers once, as printed or as refused for a dialog the person closed', async () => {
            const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
            const printing = await open({}, { printer: { pdf, dialog: 'print' } });

            expect(await printing.api.host.print({ html: '<h1>Report</h1>' }, { theme: 'light', page: { size: 'Letter' } })).toStrictEqual({
                ok: true,
                value: undefined
            });

            const canceling = await open({}, { printer: { pdf, dialog: 'cancel' } });

            expect(await canceling.api.host.print({ html: '<h1>Report</h1>' })).toStrictEqual({
                ok: false,
                error: { code: 'refused', message: 'the print was canceled' }
            });

            const reading = await open({}, { printer: { pdf } });

            expect(await reading.api.host.print({ file: 'notes.md' })).toStrictEqual({
                ok: false,
                error: { code: 'permission-denied', message: `${NAME} did not ask for the permission files.read in its manifest` }
            });
            expect(() => reading.api.host.print({} as never)).toThrow(TypeError);
            expect(() => reading.api.host.print({ html: '<p>Hi</p>' }, { theme: 'sepia' } as never)).toThrow(TypeError);

            // A node or a view prints only where it renders to a PDF, and asks what it reads first.
            expect(await reading.api.host.print({ node: { id: SEED.node.id } })).toStrictEqual({
                ok: false,
                error: { code: 'permission-denied', message: `${NAME} did not ask for the permission context.read in its manifest` }
            });

            const viewing = await open(
                { 'context.read': 'Reads', 'files.read': 'Reads' },
                { nodes: [{ id: 'shell-1', kind: 'terminal', title: 'Shell', text: '$ ls' }], printer: { pdf } }
            );

            expect(await viewing.api.host.print({ node: { id: 'shell-1' } })).toStrictEqual({
                ok: false,
                error: { code: 'unavailable', message: 'A terminal cannot be printed' }
            });
            expect(await viewing.api.host.print({ view: { id: SEED.view.id } })).toStrictEqual({
                ok: false,
                error: { code: 'unavailable', message: 'A canvas cannot be printed' }
            });
        });

        test('answers cancelled for a render its signal stopped, and hands no bytes on', async () => {
            const world = await open({}, { printer: { pdf: new Uint8Array([0x25, 0x50, 0x44, 0x46]) } });
            const stopped = new AbortController();

            stopped.abort();

            expect(await world.api.host.render({ html: '<p>Hi</p>' }, { format: 'pdf', signal: stopped.signal })).toMatchObject({
                ok: false,
                error: { code: 'cancelled' }
            });
        });

        test('answers timeout when the print does not settle in time, and hands no bytes on', async () => {
            const world = await open({}, { printer: { fails: { code: 'timeout', message: 'The document was not printed within 30 s' } } });

            expect(await world.api.host.render({ html: '<p>Slow</p>' }, { format: 'pdf' })).toStrictEqual({
                ok: false,
                error: { code: 'timeout', message: 'The document was not printed within 30 s' }
            });
        });

        test('holds bytes to the project folder and to what one read or write carries, and throws on what is no bytes', async () => {
            const world = await open({ 'files.read': 'Reads', 'files.write': 'Writes' });
            // An array over the limit answers before it is copied, so a gigabyte handed over by mistake costs nothing.
            const huge = Object.assign(new Uint8Array(EXTENSION_FILE_MAX_BYTES + 1), {
                slice: (): never => {
                    throw new Error('Copied an array over the limit');
                }
            });

            expect(await world.api.files.readBytes('../elsewhere.pdf')).toMatchObject({ ok: false, error: { code: 'outside-project' } });
            expect(await world.api.files.writeBytes('../elsewhere.pdf', Uint8Array.from([1]))).toMatchObject({ ok: false, error: { code: 'outside-project' } });
            expect(await world.api.files.writeBytes('huge.bin', huge)).toMatchObject({
                ok: false,
                error: { code: 'limit' }
            });
            expect(() => world.api.files.writeBytes('text.bin', 'text' as never)).toThrow(TypeError);
            expect(() => world.api.files.writeBytes('text.bin', Uint8Array.from([1]), { replace: 'yes' } as never)).toThrow(TypeError);
        });

        test('says nothing when it opens the view in front, and shows no failure for an action a person stopped', async () => {
            const world = await open({});
            const heard: (string | null)[] = [];

            world.api.onEvent('view.changed', ({ view }) => void heard.push(view?.id ?? null));
            world.api.views.open({ id: 'view-1' });
            world.api.defineAction({
                id: 'stops',
                title: 'Stops',
                slots: { viewToolbar: true },
                run: () => {
                    throw new DOMException('Stopped', 'AbortError');
                }
            });

            expect(heard).toEqual([]);
            expect(await world.run('stops', 'viewToolbar', {})).toStrictEqual({ ok: true, value: undefined });
            expect(world.failures()).toEqual([]);
        });

        test('tells an action in every slot what is true at its place, and hands the same to run', async () => {
            const world = await open({}, { proposed: ['viewAccessory'] });
            const seen = new Map<string, object>();
            const ran: object[] = [];
            const slots = Object.fromEntries(
                Object.keys(SLOT_CONTEXTS).map((place) => [
                    place,
                    (context: object) => {
                        seen.set(place, context);

                        return { title: place };
                    }
                ])
            );

            world.api.defineAction({ id: 'everywhere', title: 'Everywhere', slots: slots as Client.Slots, run: (context) => void ran.push(context) });

            expect(Object.keys(SLOT_CONTEXTS).sort()).toEqual([...EXTENSION_SLOT_NAMES].sort());

            for (const [place, extra] of Object.entries(SLOT_CONTEXTS) as [Client.SlotName, Record<string, unknown>][]) {
                const told = Object.fromEntries(Object.entries(extra).map(([key, value]) => [key, toldOf(value)]));
                const base = { project: SEED.project, view: SEED.view, machine: SEED.machine };

                expect({ place, title: world.slot('everywhere', place, extra) }).toEqual({ place, title: place });
                expect({ place, context: seen.get(place) }).toMatchObject({ place, context: { ...base, ...told } });
                expect({ place, run: await world.run('everywhere', place, extra) }).toStrictEqual({ place, run: { ok: true, value: undefined } });
                expect({ place, ran: ran.at(-1) }).toMatchObject({ place, ran: { ...base, ...told, slot: place } });
            }
        });

        test('answers each action of the machine with what the machine answered, in the shape its type promises', async () => {
            const asked: string[] = [];
            const permissions = Object.fromEntries(Object.values(EXTENSION_ACTIONS).map((permission) => [permission, 'Uses the machine']));
            const actions = Object.fromEntries(
                Object.entries(MACHINE_ANSWERS).map(([action, output]) => [
                    action,
                    () => {
                        asked.push(action);

                        return output;
                    }
                ])
            );
            const world = await open(permissions, { actions });

            expect(Object.keys(MACHINE_ANSWERS).sort()).toEqual(Object.keys(EXTENSION_ACTIONS).sort());

            for (const [action, output] of Object.entries(MACHINE_ANSWERS)) {
                const call = extensionActionCall(action);

                expect({ call, answer: await CALLS[call]?.(world.api) }).toEqual({ call, answer: { ok: true, value: output } });
            }

            expect(asked).toEqual(Object.keys(MACHINE_ANSWERS));
        });

        test('changes the canvas in front with canvas.write and a view with views.write, and tells what listens of each node it adds, changes and removes', async () => {
            const world = await open({ ...ALL, 'views.write': 'Renames' }, { nodes: [{ id: 'shell-1', kind: 'terminal', title: 'Shell', text: '' }] });
            const { api, createElement: h } = world;
            const heard: string[] = [];
            const stops = [
                api.onEvent('node.added', ({ node }) => void heard.push(`added ${node.kind}`)),
                api.onEvent('node.changed', ({ node }) => void heard.push(`changed ${node.id} ${node.title}`)),
                api.onEvent('node.removed', ({ node }) => void heard.push(`removed ${node.id}`))
            ];
            const file = await api.canvas.createFile('notes.md');
            const page = await api.canvas.createBrowser('https://ruimte.app');
            const note = await api.canvas.createNote({ text: 'Hi' });

            if (!file.ok || !page.ok || !note.ok) {
                throw new Error('A node was not made');
            }

            expect(await api.canvas.update(REF, { title: 'Renamed' })).toStrictEqual({ ok: true, value: undefined });
            expect(await api.canvas.writeNote(note.value, 'Hello')).toStrictEqual({ ok: true, value: undefined });
            expect(await api.canvas.arrange([REF, { id: 'shell-1' }], 'row')).toStrictEqual({ ok: true, value: undefined });
            expect(await api.canvas.link(REF, { id: 'shell-1' })).toStrictEqual({ ok: true, value: undefined });
            expect(await api.canvas.unlink(REF, { id: 'shell-1' })).toStrictEqual({ ok: true, value: undefined });
            expect(await api.views.rename({ id: SEED.view.id }, 'Board')).toStrictEqual({ ok: true, value: undefined });

            api.canvas.select([REF, { id: 'shell-1' }]);

            const Canvas = () => {
                const kinds = [file.value, page.value].map((made) => api.useNode(made).kind);
                const selected = api.useSelection().map((node) => node.id);
                const views = api.useViews().map((view) => view.name);

                return h('p', null, JSON.stringify({ kinds, title: api.useNode(REF).title, selected, views }));
            };
            const screen = await world.render(Canvas);

            expect(JSON.parse(screen.text())).toEqual({ kinds: ['file', 'browser'], title: 'Renamed', selected: ['note-1', 'shell-1'], views: ['Board'] });
            expect(world.notes()).toContainEqual({ title: 'Note', text: 'Hello' });
            expect(world.links()).toEqual([]);

            await api.canvas.remove([file.value]);

            expect(heard).toEqual(expect.arrayContaining(['added file', 'added browser', 'added note', 'changed note-1 Renamed', `removed ${file.value.id}`]));

            for (const stop of stops) {
                stop();
            }

            const told = heard.length;

            await api.canvas.createNote({ text: 'Unheard' });

            expect(heard).toHaveLength(told);
        });

        test('asks an agent once, lists the chats of the machine and sends one a message, each through the machine', async () => {
            const world = await open(
                { 'agents.run': 'Asks', 'chats.read': 'Lists', 'chats.send': 'Sends' },
                {
                    nodes: [{ id: 'chat-1', kind: 'chat', title: 'Chat', text: '', agent: { provider: 'claude', doing: 'turn' } }],
                    stream: ['Hello', ' there']
                }
            );
            const listed = await world.api.chats.list();
            const summaries = (result: typeof listed) =>
                result.ok ? result.value.map((chat) => `${chat.id} ${chat.provider} ${chat.status ?? 'none'}`) : result;

            expect(await world.api.agents.run({ prompt: 'Hi' })).toStrictEqual({ ok: true, value: { text: 'Hello there' } });
            expect(summaries(listed)).toEqual(['chat-1 claude none']);
            expect(await world.api.chats.send({ id: 'chat-1' }, 'Go on')).toStrictEqual({ ok: true, value: undefined });
            expect(world.sent()).toEqual([{ chat: 'chat-1', text: 'Go on' }]);

            // What its agent is doing comes only with `agents.status`, as the agent of a node.
            const withStatus = await open(
                { 'chats.read': 'Lists', 'agents.status': 'Shows' },
                { nodes: [{ id: 'chat-1', kind: 'chat', title: 'Chat', text: '', agent: { provider: 'claude', doing: 'turn' } }] }
            );

            expect(summaries(await withStatus.api.chats.list())).toEqual(['chat-1 claude running']);
        });

        test('reads the machine, the theme, the nodes, a chat and its words in a surface, and hears an event there and what server/ says', async () => {
            const world = await open(
                { 'chats.read': 'Reads', 'agents.status': 'Shows' },
                { nodes: [{ id: 'chat-1', kind: 'chat', title: 'Chat', text: '', agent: { provider: 'codex', doing: 'turn' } }] }
            );
            const { api, createElement: h } = world;
            const heard: string[] = [];
            const Surface = () => {
                const { language, t } = api.useLocale();
                const chat = api.useChat(CHAT);

                api.useEvent('selection.changed', ({ nodes }) => void heard.push(`selected ${nodes.length}`));
                api.useServerEvent<{ count: number }>('counted', ({ count }) => void heard.push(`counted ${count}`));

                return h(
                    'p',
                    null,
                    [
                        api.useMachine().id,
                        api.useTheme().side,
                        api
                            .useNodes()
                            .map((node) => node.id)
                            .join('+'),
                        api.useNodes((node) => node.kind === 'chat').length,
                        `${chat?.id} ${chat?.provider} ${chat?.status}`,
                        api.useChat({ id: 'gone' }) === null ? 'no gone' : 'gone',
                        language,
                        t('greeting', { name: 'Bas' })
                    ].join(' ')
                );
            };
            const screen = await world.render(Surface);

            await screen.until(() => screen.text() !== '');

            expect(screen.text()).toBe(`${SEED.machine.id} dark note-1+chat-1 1 chat-1 codex running no gone en greeting`);

            world.select(['note-1']);
            await world.fromServerEvent('counted', { count: 2 });
            await screen.until(() => heard.length === 2);

            expect(heard).toEqual(['selected 1', 'counted 2']);
        });

        test('hears what server/ says outside a component, until it stops', async () => {
            const world = await open({});
            const heard: number[] = [];
            const stop = world.api.onServerEvent<{ count: number }>('counted', ({ count }) => void heard.push(count));
            const stopTyped = world.api.serverEvents<{ counted: { count: number } }>().on('counted', ({ count }) => void heard.push(count * 10));

            await world.fromServerEvent('counted', { count: 1 });
            await world.fromServerEvent('other', { count: 9 });
            stop();
            stopTyped();
            await world.fromServerEvent('counted', { count: 2 });

            expect(heard).toEqual([1, 10]);
        });

        test('reads the agents of the canvas in front and the plan windows of the machine with their permission', async () => {
            const world = await open(
                { 'agents.status': 'Shows', 'usage.read': 'Shows' },
                {
                    nodes: [
                        { id: 'chat-1', kind: 'chat', title: 'Chat', text: '', agent: { provider: 'codex', doing: 'turn' } },
                        { id: 'shell-1', kind: 'terminal', title: 'Agent', text: '', agent: { provider: 'claude', doing: 'waits' } }
                    ],
                    limits: [{ provider: 'claude', plan: 'max', windows: [{ label: 'Session', used: 0.4, resetsAt: 2 }] }]
                }
            );
            const { api, createElement: h } = world;
            const Agents = () =>
                h(
                    'p',
                    null,
                    JSON.stringify({
                        agents: api.useAgents().map((agent) => `${agent.id} ${agent.status}`),
                        limits: api.useUsageLimits()
                    })
                );
            const screen = await world.render(Agents);

            await screen.until(() => screen.text().includes('Session'));

            expect(JSON.parse(screen.text())).toEqual({
                agents: ['chat-1 running', 'shell-1 needsYou'],
                limits: [{ provider: 'claude', plan: 'max', windows: [{ label: 'Session', used: 0.4, resetsAt: 2 }] }]
            });
        });

        test('fails a surface that calls a hook without its permission, in the words of Ruimte', async () => {
            const world = await open({});
            const { api, createElement: h } = world;

            expect(Object.keys(HOOK_CALLS)).toEqual([...HOOKS]);

            for (const [hook, call] of Object.entries(HOOK_CALLS)) {
                const Fails = () => {
                    try {
                        call(api);

                        return h('p', null, 'drew');
                    } catch (e) {
                        return h('p', null, e instanceof Error ? e.message : String(e));
                    }
                };
                const screen = await world.render(Fails);

                expect({ hook, shows: screen.text() }).toEqual({
                    hook,
                    shows: `${NAME} did not ask for the permission ${EXTENSION_CLIENT_PERMISSIONS[hook]} in its manifest`
                });
            }
        });

        test('registers each surface, source and command where Ruimte keeps it, by the id it was given', async () => {
            const world = await open({});

            for (const [kind, define] of Object.entries(DEFINES) as [DefinedKind, (api: typeof Client) => void][]) {
                expect({ kind, before: world.defined(kind) }).toEqual({ kind, before: [] });

                define(world.api);

                expect({ kind, after: world.defined(kind) }).toEqual({ kind, after: ['probe'] });
            }
        });

        test('asks a person through the dialogs of Ruimte and an overlay of its own, and tells them what it did', async () => {
            const world = await open({}, { person: { prompt: 'Typed', pick: 'Second', overlay: { chose: 2 } } });
            const { api } = world;
            const overlay = api.defineOverlay<{ start: number }, { chose: number }>({ id: 'probe', title: 'Probe', component: LAZY });

            expect(await api.host.confirm({ title: 'Remove it?', body: 'It goes for good' })).toBe(true);
            expect(await api.host.prompt({ title: 'Its name?' })).toBe('Typed');
            expect(await api.host.prompt({ title: 'Its key?', masked: true })).toBe('Typed');
            expect(await api.host.pick({ title: 'Which?', items: [{ at: 1 }, { at: 2 }], label: ({ at }) => (at === 1 ? 'First' : 'Second') })).toEqual({
                at: 2
            });
            expect(await overlay.open({ start: 1 })).toEqual({ chose: 2 });

            api.host.notify('Done');

            expect(world.notified()).toEqual(['Done']);
        });
    });
}
