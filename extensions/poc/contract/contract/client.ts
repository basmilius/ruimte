/*
 * What the client of an extension does, held the same way against the test host (`test/client.dom.test.ts`) and the
 * client host of Ruimte (`apps/client/src/extensions/host/contract.dom.test.tsx`), so the two cannot drift apart.
 * Each world seeds `SEED` and gives the API of `poc.contract` with the permissions a scenario asks for.
 */
import { describe, expect, setSystemTime, test } from 'bun:test';
import { EXTENSION_CLIENT_PERMISSIONS, EXTENSION_FILE_MAX_BYTES, EXTENSION_SLOT_NAMES, EXTENSION_UI_NAMES } from '@ruimte/contracts/extension-client';
import { EXTENSION_MACHINE_EVENTS, EXTENSION_PROJECT_CALL_NAMES } from '@ruimte/contracts/extension-project-calls';
import { NODE_ACCENT_COLORS } from '@ruimte/contracts/node-accents';
import { act as reactAct } from 'react';
import type * as Client from '../../../../packages/extension/client';
import type * as Ui from '../../../../packages/extension/ui';
import { HOLDS, type ActionAnswers, type OpenProjectWorld } from './project';

type Result<Value> = Client.Result<Value>;

/* React's `act` in either world: the client's tests have its flag on throughout, the test host only for a step of its own. */
async function act(work: () => Promise<void>): Promise<void> {
    const scope = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const before = scope.IS_REACT_ACT_ENVIRONMENT;

    scope.IS_REACT_ACT_ENVIRONMENT = true;

    try {
        await reactAct(work);
    } finally {
        scope.IS_REACT_ACT_ENVIRONMENT = before;
    }
}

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
    view: { id: 'view-1', kind: 'canvas', name: 'Plan', icon: null },
    node: { id: 'note-1', kind: 'note', title: 'First' },
    machine: { id: 'local' }
} as const;

export interface ContractScreen {
    text(): string;
    /* How many elements a selector finds. */
    count(selector: string): number;
    click(label: string): Promise<void>;
    until(check: () => unknown): Promise<void>;
    /* Takes it off the page. A scenario that goes on without its screen does, so nothing draws unseen meanwhile. */
    unmount(): void | Promise<void>;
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
    | { id: string; kind: 'extension'; type: string; data: Client.Json };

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
    actions?: ActionAnswers;
    /* Told of each write to the repository, with what the call named first. */
    changed?(call: string, what: unknown): void;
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
    /*
     * What a person answers: the text they type, the item they pick by its label or its place in the list, and what they close an
     * overlay with. They say yes to a confirmation.
     */
    person?: { prompt: string; pick: string | number; overlay: Client.Json };
    /* The person says no to every confirmation. */
    declines?: true;
    /*
     * The save and open dialogs of the desktop app, answered as the person does: where they save, the file or folder they
     * pick, or null for a canceled dialog. Without them the world has no dialog to save or pick with, as in a browser.
     */
    dialogs?: { save: string | null; pick: Client.PickedFile | null; folder?: string | null };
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
    /* What is in the Output of the project. */
    artifacts?: { id: string; title: string }[];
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
    /*
     * The machine takes no write from here until the function this answers is called. Then it takes each in order and, as it
     * does, tells of it before it answers.
     */
    holdStorage(): () => Promise<void>;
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
    /* Each node `canvas.reveal` went to, and the view in front now. */
    revealed(): string[];
    inFront(): string | null;
    /* The panel of this extension that is open, by the id it gave it. */
    panel(): string | null;
    /* What `host.openUrl` and `host.openSettings` opened, in order: the address, or `settings`. */
    opened(): string[];
    /* The icon of its pack this extension gives a file, by the file's path, or null for one it gives none. */
    fileIcon(path: string): Promise<string | null>;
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
    openEditor(path: string): Promise<{
        marks(): { line: number; endLine: number; kind: string }[];
        /* The person selecting from one place to another in its text, which `files` of the seed holds. Both count from 1. */
        select(from: { line: number; column: number }, to: { line: number; column: number }): Promise<void>;
        close(): Promise<void>;
    }>;
    /* A person picking another language for Ruimte. */
    setLanguage(language: string): Promise<void>;
    /* A person choosing a value for a field of that section. */
    chooseProjectSetting(key: string, value: Client.SettingValue): Promise<void>;
    /* A person choosing a value for a field of the extension's settings that belongs to the machine. */
    chooseMachineSetting(key: string, value: Client.SettingValue): Promise<void>;
    /* What of Output opened, by its id. */
    openedArtifacts(): string[];
    /* The diff that opened last, by the whole path of its file. */
    openedDiff(): { path: string; staged: boolean } | null;
    /* The place the last file opened at, by its whole path, or null where none named one. */
    openedAt(): { path: string; line: number; column?: number | undefined } | null;
    /* The ids of what this extension registered with one define function, where Ruimte keeps it. */
    defined(kind: DefinedKind): string[];
    /* `server/` saying `emit(name, payload)`. */
    fromServerEvent(name: string, payload: Client.Json): Promise<void>;
    /* A person deleting a view of the project. */
    removeView(id: string): Promise<void>;
    /* The window going to another project, or to none. */
    goTo(project: { id: string; name: string; folder: string } | null): Promise<void>;
    /* The machine telling of an event of the project, to whoever asked it to. */
    fromMachine(name: string, payload: object): Promise<void>;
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

/* A world of the client as the scenarios both sides share take it (`project.ts`). */
export function clientProjectWorld(open: OpenClientWorld): OpenProjectWorld {
    return async (permissions, { actions = {}, files, changed } = {}) => {
        const world = await open(permissions, {
            actions,
            ...(files === undefined ? {} : { files }),
            ...(changed === undefined ? {} : { changed }),
            nodes: [{ id: CHAT.id, kind: 'chat', title: 'Chat', text: 'The thread' }]
        });
        const heard: { name: string; payload: object }[] = [];

        // A node only goes on a canvas once the extension says how it draws.
        world.api.defineNode({ id: 'probe', title: 'Probe', component: async () => ({ default: () => null }) });

        return {
            api: world.api,
            side: 'client',
            name: NAME,
            canvas: { id: SEED.view.id },
            events: EXTENSION_MACHINE_EVENTS,
            follow: async (names) => {
                for (const name of names) {
                    world.api.onEvent(name, (payload) => void heard.push({ name, payload }));
                }
            },
            tell: world.fromMachine,
            heard: async () => heard
        };
    };
}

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

/* What only `client/` adds to an area, beside the calls of a project that `project.ts` holds. */
const CALLS: Readonly<Record<string, (api: typeof Client) => unknown>> = {
    'agents.stream': async (api) => {
        for await (const piece of api.agents.stream('Hi')) {
            return piece;
        }

        return null;
    },
    'canvas.remove': (api) => api.canvas.remove([REF]),
    'views.remove': (api) => api.views.remove({ id: 'view-1' })
};
const HOOKS = new Set(['useAgents', 'useAgent', 'useSubagents', 'useChat', 'useUsageLimits', 'useEditorSelection', 'Chat']);

/* Each hook of the permission table, called as a surface calls it. */
const HOOK_CALLS: Readonly<Record<string, (api: typeof Client) => unknown>> = {
    useAgents: (api) => api.useAgents(),
    useAgent: (api) => api.useAgent(REF),
    useSubagents: (api) => api.useSubagents(REF),
    useChat: (api) => api.useChat({ id: 'chat-1' }),
    useUsageLimits: (api) => api.useUsageLimits(),
    useEditorSelection: (api) => api.useEditorSelection(),
    // A component, which a surface draws; called as a function it runs in the surface that calls it.
    Chat: (api) => api.Chat({ chat: CHAT })
};

const FILE: Client.FileInfo = { path: 'src/app.ts', absolutePath: `${SEED.project.folder}/src/app.ts`, name: 'app.ts', extension: 'ts' };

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
    diffToolbar: { repository: '.' },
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
        test('refuses a call only a client has without its permission, before anything else, in the words of Ruimte', async () => {
            const world = await open({});
            const held = [...Object.keys(CALLS), ...EXTENSION_PROJECT_CALL_NAMES];

            expect(Object.keys(EXTENSION_CLIENT_PERMISSIONS).filter((call) => !HOOKS.has(call) && call !== 'FileDocument' && !held.includes(call))).toEqual([]);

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

        test('draws what the person typed last while the machine still tells of what they typed before', async () => {
            const world = await open({});
            const { api, createElement: h } = world;
            const drawn: string[] = [];
            const Field = () => {
                const [text, setText] = api.useStorage('text', 'a', 'machine');

                drawn.push(text);

                return h('button', { type: 'button', onClick: () => setText(`${text}b`) }, text);
            };
            const screen = await world.render(Field);
            const release = world.holdStorage();

            await screen.click('a');
            await screen.click('ab');

            expect(screen.text()).toBe('abb');
            expect(await api.storage.machine.get('text')).toStrictEqual({ ok: true, value: undefined });

            drawn.length = 0;
            await release();
            await screen.click('abb');

            expect(screen.text()).toBe('abbb');
            expect(drawn).not.toContain('ab');
            expect(await api.storage.machine.get('text')).toStrictEqual({ ok: true, value: 'abbb' });
        });

        test('makes the next value from the last with a function, however often it is called before the next draw', async () => {
            const world = await open({});
            const { api, createElement: h } = world;

            await api.storage.machine.set('count', 5);

            const Counts = () => {
                const scopes = (['computer', 'project', 'machine'] as const).map((scope) => [scope, ...api.useStorage('count', 0, scope)] as const);
                const add = () => {
                    for (const [, , set] of [...scopes, ...scopes]) {
                        set((last) => last + 1);
                    }
                };

                return h('button', { type: 'button', onClick: add }, scopes.map(([scope, count]) => `${scope} ${count}`).join(' '));
            };
            const screen = await world.render(Counts);

            await screen.until(() => screen.text() === 'computer 0 project 0 machine 5');
            await screen.click('computer 0 project 0 machine 5');
            await screen.until(() => screen.text() === 'computer 2 project 2 machine 7');

            expect(await api.storage.machine.get('count')).toStrictEqual({ ok: true, value: 7 });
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
                node: { ...SEED.node, linkedTo: [], group: null, view: { id: 'view-1' } }
            });
            expect(await world.run('probe', 'nodeHeader', { node: { id: 'note-1' } })).toStrictEqual({ ok: true, value: undefined });
            expect(ran[0]).toMatchObject({ slot: 'nodeHeader', node: { id: 'note-1', title: 'First' } });
            expect(ran[0]?.signal).toBeInstanceOf(AbortSignal);
            expect(await world.run('breaks', 'viewToolbar', {})).toStrictEqual({ ok: false, error: { code: 'failed', message: 'On purpose' } });
            expect(world.failures()).toEqual([{ text: 'Breaks', detail: 'On purpose' }]);
        });

        test('writes a note beside a node and links the two, with value undefined for a link', async () => {
            const world = await open(ALL);
            const note = await world.api.canvas.createNote('Short', { title: 'Summary', beside: { id: 'note-1' } });

            expect(note.ok).toBe(true);

            if (!note.ok) {
                return;
            }

            expect(await world.api.canvas.link({ id: 'note-1' }, note.value)).toStrictEqual({ ok: true, value: undefined });
            expect(await world.api.canvas.link({ id: 'gone' }, note.value)).toStrictEqual({
                ok: false,
                error: { code: 'not-found', message: 'No node gone on a canvas of this project' }
            });
            expect(world.notes()).toContainEqual({ title: 'Summary', text: 'Short' });
            expect(world.links()).toContainEqual({ from: 'note-1', to: note.value.id });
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

        test('tells a listener that starts inside another one of the next event, and of the open project once', async () => {
            const world = await open({});
            const heard: string[] = [];
            const stopFirst = world.api.onEvent('project.opened', () => {
                stopFirst();
                world.api.onEvent('project.opened', ({ project }) => void heard.push(`opened ${project.id}`));
            });
            const stopSelection = world.api.onEvent('selection.changed', () => {
                stopSelection();
                world.api.onEvent('selection.changed', ({ nodes }) => void heard.push(`selected ${nodes.length}`));
            });

            await act(async () => undefined);
            world.select(['note-1']);
            expect(heard).toEqual([`opened ${SEED.project.id}`]);

            world.select([]);
            expect(heard).toEqual([`opened ${SEED.project.id}`, 'selected 0']);
        });

        test('hears of a new node, group or view before that it is selected or in front', async () => {
            const world = await open({ 'canvas.write': 'Writes', 'views.write': 'Adds views' });
            const { api } = world;
            const heard: string[] = [];

            api.onEvent('selection.changed', ({ nodes }) => void heard.push(`selected ${nodes.map((node) => node.id).join()}`));
            api.onEvent('view.opened', ({ view }) => void heard.push(`opened ${view?.id}`));
            api.onEvent('node.added', ({ node }) => void heard.push(`node ${node.id}`));
            api.onEvent('view.added', ({ view }) => void heard.push(`view ${view.id}`));

            const saw = async (make: () => Promise<Client.Result<{ id: string }>>): Promise<{ id: string; heard: string[] }> => {
                heard.length = 0;

                let id = '';

                await act(async () => {
                    const made = await make();

                    id = made.ok ? made.value.id : made.error.message;
                });

                return { id, heard: [...heard] };
            };
            const note = await saw(() => api.canvas.createNote('Short'));

            expect(note.heard).toEqual([`node ${note.id}`, `selected ${note.id}`]);

            const group = await saw(() => api.canvas.group([{ id: note.id }]));

            expect(group.heard).toEqual([`node ${group.id}`, `selected ${group.id}`]);

            const view = await saw(() => api.views.create({ kind: 'canvas', name: 'Next' }));

            expect(view.heard.slice(0, 2)).toEqual([`view ${view.id}`, `opened ${view.id}`]);
        });

        test('hears that nothing is selected once another view comes in front, and not again while that stays so', async () => {
            const world = await open(
                {},
                {
                    views: [
                        { id: 'page', kind: 'browser', name: 'Page' },
                        { id: 'other', kind: 'browser', name: 'Other' }
                    ]
                }
            );
            const heard: string[] = [];

            world.api.onEvent('view.opened', ({ view }) => void heard.push(`opened ${view?.id}`));
            world.api.onEvent('selection.changed', ({ nodes }) => void heard.push(`selected ${nodes.map((node) => node.id).join()}`));

            world.select(['note-1']);
            world.select(['note-1']);
            await act(async () => world.api.views.open({ id: 'page' }));
            await act(async () => world.api.views.open({ id: 'other' }));

            expect(heard).toEqual(['selected note-1', 'opened page', 'selected ', 'opened other']);
        });

        test('hears of the project that is open already, and the window leaving it and going to one', async () => {
            const world = await open({});
            const heard: string[] = [];

            world.api.onEvent('project.closed', ({ project }) => void heard.push(`left ${project.id}`));
            world.api.onEvent('project.opened', ({ project }) => void heard.push(`at ${project.id} ${project.name} ${project.folder}`));

            // After the module that starts the listener, so a listener further down it is there too.
            expect(heard).toEqual([]);

            await act(async () => undefined);
            await world.goTo({ id: 'project-b', name: 'B', folder: '/work/b' });
            await world.goTo(null);

            expect(heard).toEqual([
                `at ${SEED.project.id} ${SEED.project.name} ${SEED.project.folder}`,
                `left ${SEED.project.id}`,
                'at project-b B /work/b',
                'left project-b'
            ]);
        });

        test('knows the project in front outside a component, and none on the start screen', async () => {
            const { api, goTo } = await open({});

            expect(api.currentProject()).toEqual(SEED.project);

            await goTo({ id: 'project-b', name: 'B', folder: '/work/b' });

            expect(api.currentProject()).toEqual({ id: 'project-b', name: 'B', folder: '/work/b' });

            await goTo(null);

            expect(api.currentProject()).toBeNull();
        });

        test('holds the calls of inProject to that project, and reaches no other once it is no longer in front', async () => {
            const world = await open({ 'canvas.write': 'Writes', 'chats.read': 'Reads' });
            const held = world.api.inProject(SEED.project);
            const gone = { ok: false, error: { code: 'unavailable', message: 'That project is no longer in front' } } as const;

            expect(await held.canvas.createNote('Hi')).toMatchObject({ ok: true });
            expect(world.notes()).toHaveLength(1);
            expect(await held.git.status()).toStrictEqual({
                ok: false,
                error: { code: 'permission-denied', message: `${NAME} did not ask for the permission git.read in its manifest` }
            });

            await world.goTo({ id: 'project-b', name: 'B', folder: '/work/b' });

            expect(await held.canvas.createNote('Hi')).toStrictEqual(gone);
            expect(await held.files.open('notes.md')).toStrictEqual(gone);
            expect(await held.chats.list()).toStrictEqual(gone);

            held.canvas.select([REF]);

            expect(world.api.currentProject()?.id).toBe('project-b');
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

        test('hands a node itself, and makes the data of each new one', async () => {
            const world = await open(ALL);
            const { api, createElement: h } = world;
            let made = 0;
            const Ticket = ({ node, ...rest }: { node: Client.NodeRef }) =>
                h('p', null, `${node.id} holds ${api.useNodeData<{ number: number }>()[0].number}${Object.keys(rest).join()}`);

            api.defineNode({
                id: 'ticket',
                title: 'Ticket',
                initialData: () => ({ number: (made += 1) }),
                // Drawn with the world's own React, which this file does not type.
                component: async () => ({ default: Ticket as unknown as () => null })
            });

            const first = api.unwrap(await api.canvas.createNode('ticket'));
            const second = api.unwrap(await api.canvas.createNode('ticket'));

            api.unwrap(await api.canvas.createNode('ticket', { data: { number: 9 } }));

            for (const [index, { id }] of [first, second].entries()) {
                const node = await world.renderNode('ticket', id);

                await node.until(() => node.text() === `${id} holds ${index + 1}`);
            }

            expect(made).toBe(2);
        });

        test('writes the data of a node over what its component drew, and over nothing written since', async () => {
            type Count = { count: number };

            const world = await open(ALL);
            const { api, createElement: h } = world;
            const drawn: ((next: Count | ((last: Count) => Count)) => boolean)[] = [];
            const Counter = () => {
                const [{ count }, set] = api.useNodeData<Count>();

                drawn.push(set);

                return h('p', null, `count ${count}`);
            };

            api.defineNode({ id: 'counter', title: 'Counter', initialData: { count: 1 }, component: async () => ({ default: Counter as () => null }) });

            const made = api.unwrap(await api.canvas.createNode('counter'));
            const node = await world.renderNode('counter', made.id);

            await node.until(() => node.text() === 'count 1');

            const before = drawn.at(-1)!;

            await act(async () => void (await api.canvas.update(made, { data: { count: 5 } })));
            await node.until(() => node.text() === 'count 5');

            expect(before({ count: 2 })).toBe(false);
            await act(async () => expect(before(({ count }) => ({ count: count + 1 }))).toBe(true));
            await node.until(() => node.text() === 'count 6');
            await act(async () => expect(drawn.at(-1)!({ count: 7 })).toBe(true));
            await node.until(() => node.text() === 'count 7');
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

        test('opens a terminal on the canvas in front, and types into and stops only a terminal it opened itself', async () => {
            const world = await open(
                { 'terminals.control': 'Opens and types' },
                { nodes: [{ id: 'shell-1', kind: 'terminal', title: 'Shell', text: 'The screen' }] }
            );
            const opened = await world.api.terminals.open({ title: 'Build', beside: { id: 'shell-1' } });

            expect(opened).toStrictEqual({ ok: true, value: { id: expect.any(String) } });

            const terminal = opened.ok ? opened.value : { id: '' };

            expect(await world.api.terminals.write(terminal, 'ls\n')).toStrictEqual({ ok: true, value: undefined });
            expect(world.typed()).toEqual([{ terminal: terminal.id, text: 'ls\n' }]);
            expect(await world.api.terminals.write({ id: 'shell-1' }, 'rm -rf .\n')).toStrictEqual({
                ok: false,
                error: { code: 'refused', message: 'poc.contract did not open the terminal shell-1, so it cannot type into it' }
            });
            expect(world.typed()).toHaveLength(1);
            expect(await world.api.terminals.stop({ id: 'shell-1' })).toStrictEqual({
                ok: false,
                error: { code: 'refused', message: 'poc.contract did not open the terminal shell-1, so it cannot stop it' }
            });
            expect(await world.api.terminals.stop(terminal)).toStrictEqual({ ok: true, value: true });
            expect(await world.api.terminals.stop(terminal)).toStrictEqual({ ok: true, value: false });
        });

        test('starts an agent as a node on the canvas in front, and as a view of its own with no canvas there', async () => {
            const world = await open({ 'agents.start': 'Starts' }, { views: [{ id: 'page', kind: 'browser', name: 'Page' }] });
            const onCanvas = await world.api.agents.start({ prompt: 'Hi' });

            world.api.views.open({ id: 'page' });

            const alone = await world.api.agents.start({ prompt: 'Hi' });

            expect([onCanvas.ok, alone.ok]).toEqual([true, true]);
            expect(world.started()).toEqual(['canvas', 'view']);
        });

        test('puts a terminal and an agent on the canvas of the node beside it or the one named, and refuses any other place', async () => {
            const world = await open(
                { 'agents.start': 'Starts', 'canvas.write': 'Writes', 'context.read': 'Reads', 'terminals.control': 'Opens' },
                {
                    views: [{ id: 'page', kind: 'browser', name: 'Page' }],
                    nodes: [{ id: 'far-1', kind: 'terminal', title: 'Far', text: '', view: 'plan' }]
                }
            );
            const { agents, canvas, terminals, views } = world.api;
            const placeOf = async (made: Client.Result<Client.NodeRef>): Promise<string | null> => {
                const nodes = await canvas.nodes();

                return made.ok && nodes.ok ? (nodes.value.find(({ id }) => id === made.value.id)?.view.id ?? null) : 'not made';
            };
            const codeOf = async (made: Promise<Client.Result<Client.NodeRef>>): Promise<string> => {
                const answer = await made;

                return answer.ok ? 'made' : answer.error.code;
            };
            const beside = { id: 'far-1' };

            expect(await placeOf(await terminals.open({ beside }))).toBe('plan');
            expect(await placeOf(await agents.start({ beside }))).toBe('plan');
            expect(await placeOf(await agents.start({ view: { id: 'plan' } }))).toBe('plan');
            expect(await placeOf(await terminals.open())).toBe(SEED.view.id);

            for (const view of [{ id: 'page' }, { id: 'gone' }]) {
                expect(await codeOf(agents.start({ view }))).toBe('no-canvas');
            }

            for (const place of [{ beside: { id: 'gone' } }, { beside, view: { id: SEED.view.id } }]) {
                expect(await codeOf(agents.start(place))).toBe('not-found');
            }

            expect(await codeOf(terminals.open({ beside: { id: 'gone' } }))).toBe('not-found');

            views.open({ id: 'page' });
            expect(await placeOf(await terminals.open())).toBeNull();
            expect(await placeOf(await terminals.open({ beside }))).toBe('plan');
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

        test('asks nothing for .use() beside a component that reads the same, and asks again for one that opens later', async () => {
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
            const Count = () => {
                const count = api.useServer<{ count(): Promise<number> }>().count.use();

                return h('p', null, `call ${count.ok ? count.value : count.error.code}`);
            };
            const first = await world.render(Count);

            await first.until(() => first.text() === 'call 1');

            const beside = await world.render(Count);

            await beside.until(() => beside.text() === 'call 1');
            expect(calls).toBe(1);

            await first.unmount();
            await beside.unmount();

            try {
                setSystemTime(new Date(Date.now() + 60_000));

                const later = await world.render(Count);

                await later.until(() => later.text() === 'call 2');
                expect(calls).toBe(2);
            } finally {
                setSystemTime();
            }
        });

        test('keeps the last answer of .use() on screen until the new one is in, a failure too', async () => {
            const next: ReturnType<typeof Promise.withResolvers<string>>[] = [];
            const world = await open(
                {},
                {
                    server: {
                        word: () => {
                            const answer = Promise.withResolvers<string>();

                            next.push(answer);

                            return next.length === 1 ? 'first' : answer.promise;
                        }
                    }
                }
            );
            const { api, createElement: h } = world;
            const settled: string[] = [];
            let reload = async (): Promise<void> => undefined;
            const Word = () => {
                const server = api.useServer<{ word(): Promise<string> }, CountEvents>({ reloadOn: ['count.changed'] });
                const word = server.word.use();

                reload = () => server.word.reload();

                return h('p', {}, word.ok ? word.value : word.error.message);
            };
            const screen = await world.render(Word);

            await screen.until(() => screen.text() === 'first');
            void reload().then(() => settled.push('second'));
            await screen.until(() => next.length === 2);

            expect(screen.text()).toBe('first');
            expect(settled).toEqual([]);

            next[1]!.reject(new Error('The disk is full'));
            await screen.until(() => screen.text() === 'The disk is full');

            expect(settled).toEqual(['second']);

            await world.fromServerEvent('count.changed', { by: 1 });
            await screen.until(() => next.length === 3);

            expect(screen.text()).toBe('The disk is full');

            next[2]!.resolve('third');
            await screen.until(() => screen.text() === 'third');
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
            const running = world.api.agents.run('Hi', { signal: controller.signal });

            await world.streamAsked();
            controller.abort(new Error('Not needed'));

            expect(await running).toEqual({ ok: false, error: { code: 'cancelled', message: 'The run was stopped' } });
            expect(world.streamStopped()).toBe(true);
            expect(await world.api.agents.run('Hi', { signal: AbortSignal.abort(new Error('Too late')) })).toEqual({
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

                for await (const piece of api.agents.stream('Hi', signal === undefined ? {} : { signal })) {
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

            for await (const piece of api.agents.stream('Hi')) {
                pieces.push(piece.ok ? piece.value.text : `${piece.error.code}: ${piece.error.message}`);
            }

            expect(pieces).toEqual(['First', 'Second', 'failed: Broke']);
        });

        test('stops the run of a stream aborted after its first piece, which then ends with cancelled', async () => {
            const world = await open({ 'agents.run': 'Answers' }, { stream: ['First'], streamEnd: 'waits' });
            const controller = new AbortController();
            const pieces: string[] = [];

            for await (const piece of world.api.agents.stream('Hi', { signal: controller.signal })) {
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

                for await (const piece of world.api.agents.stream('Hi', { signal: controller.signal })) {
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

        test('answers the code and the words an ExtensionError of server/ says, which unwrap keeps', async () => {
            const world = await open(
                {},
                {
                    server: {
                        refuses: () => {
                            throw new world.api.ExtensionError('conflict', 'It is taken');
                        }
                    }
                }
            );
            const answer = await world.api.getServer<{ refuses(): Promise<void> }>().refuses();

            expect(answer).toStrictEqual({ ok: false, error: { code: 'conflict', message: 'It is taken' } });
            expect(() => world.api.unwrap(answer)).toThrow(expect.objectContaining({ name: 'ExtensionError', code: 'conflict', message: 'It is taken' }));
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
            const made = await api.views.create({ kind: 'canvas', name: 'Next' });

            if (!made.ok) {
                throw new Error(made.error.message);
            }

            const note = await api.canvas.createNote('Hi');

            if (!note.ok) {
                throw new Error(note.error.message);
            }

            const Where = () => h('p', null, `${api.useActiveView()?.id} ${api.useNode(note.value).view.id}`);
            const screen = await world.render(Where);

            expect(screen.text()).toBe(`${made.value.id} ${made.value.id}`);
        });

        test('makes a note the size and title of a note, centered beside its node on the grid, and selects it', async () => {
            const world = await open(ALL);
            const { api, createElement: h } = world;
            const note = await api.canvas.createNote('Hi', { beside: REF });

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

        test('groups nodes in the frame a person would draw, and selects the group', async () => {
            const world = await open(ALL);
            const { api, createElement: h } = world;
            const group = await api.canvas.group([REF]);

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
                expect(await api.canvas.group([group.value])).toStrictEqual({
                    ok: false,
                    error: { code: 'refused', message: 'These nodes make no group' }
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

            expect(await world.api.canvas.link(REF, REF)).toMatchObject({ ok: false, error: { code: 'refused' } });
            expect(await world.api.canvas.link(REF, { id: 'gone' })).toMatchObject({ ok: false, error: { code: 'not-found' } });
            await world.api.canvas.link({ id: 'shell-1' }, { id: 'chat-1' });

            expect(world.links()).toEqual([
                { from: 'shell-1', to: 'chat-1' },
                { from: 'chat-1', to: 'shell-1' }
            ]);
        });

        test('removes only what is on the canvas in front, and leaves nothing selected', async () => {
            const world = await open({ ...ALL, 'context.read': 'Reads' }, { nodes: [{ id: 'shell-1', kind: 'terminal', title: 'Shell', text: '' }] });
            const { api, createElement: h } = world;
            const text = await api.canvas.createText('Loose');

            if (!text.ok) {
                throw new Error(text.error.message);
            }

            world.select(['note-1', 'shell-1']);

            expect(await api.canvas.remove([{ id: 'gone' }])).toMatchObject({ ok: false, error: { code: 'not-found' } });
            expect(await api.canvas.remove([REF, text.value])).toStrictEqual({ ok: true, value: true });
            expect(await api.canvas.texts()).toStrictEqual({ ok: true, value: [] });
            expect(await api.canvas.remove([REF, text.value])).toMatchObject({ ok: false, error: { code: 'not-found' } });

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

                await screen.unmount();
            }
        });

        test('hears agent.status only with agents.status, and a module without it still loads', async () => {
            const seed: WorldSeed = { nodes: [{ id: 'chat-1', kind: 'chat', title: 'Chat', text: '', agent: { provider: 'codex', doing: 'turn' } }] };

            for (const [permissions, heard] of [
                [{}, []],
                [{ 'agents.status': 'Shows' }, ['chat-1 idle']]
            ] as const) {
                const world = await open(permissions, seed);
                const told: string[] = [];
                const stop = world.api.onEvent('agent.status', ({ node, status }) => void told.push(`${node.id} ${status}`));

                await world.finishTurn('chat-1');
                stop();

                expect({ permissions, told }).toEqual({ permissions, told: [...heard] });
            }
        });

        test('opens something of Output, and answers not-found for what is not in that of the project', async () => {
            const { api, openedArtifacts } = await open({}, { artifacts: [{ id: 'report', title: 'Report' }] });

            expect(await api.artifacts.open({ id: 'report' })).toStrictEqual({ ok: true, value: undefined });
            expect(await api.artifacts.open({ id: 'report' }, { version: { id: 'report-1' } })).toStrictEqual({ ok: true, value: undefined });
            expect(await api.artifacts.open({ id: 'gone' })).toMatchObject({ ok: false, error: { code: 'not-found' } });
            expect([...new Set(openedArtifacts())]).toEqual(['report']);
        });

        test('opens a file of the project, at a place when it names one, and none outside the project folder', async () => {
            const { api, openedAt } = await open({});

            expect(await api.files.open('notes.md')).toStrictEqual({ ok: true, value: undefined });
            expect(await api.files.open('src/app.ts', { line: 12, column: 3 })).toStrictEqual({ ok: true, value: undefined });
            expect(openedAt()).toEqual({ path: `${SEED.project.folder}/src/app.ts`, line: 12, column: 3 });
            expect(() => api.files.open('src/app.ts', { line: 0 })).toThrow(TypeError);

            for (const path of ['/elsewhere/notes.md', '../notes.md']) {
                expect(await api.files.open(path)).toStrictEqual({
                    ok: false,
                    error: { code: 'outside-project', message: `${path} is outside the project folder` }
                });
            }
        });

        test('opens the diff of a file without a permission, and refuses what git.diff refuses', async () => {
            const { api, openedDiff } = await open({});
            const codes: Record<string, string> = {};

            expect(await api.git.openDiff('notes.md')).toStrictEqual({ ok: true, value: undefined });
            expect(openedDiff()).toEqual({ path: `${SEED.project.folder}/notes.md`, staged: false });
            expect(await api.git.openDiff('src/app.ts', { staged: true })).toStrictEqual({ ok: true, value: undefined });

            const last = { path: `${SEED.project.folder}/src/app.ts`, staged: true };

            expect(openedDiff()).toEqual(last);

            for (const path of ['../notes.md', '.git/config', '.ruimte/project.json']) {
                const answer = await api.git.openDiff(path);

                codes[path] = answer.ok ? 'opened' : answer.error.code;
            }

            expect(codes).toEqual({ '../notes.md': 'outside-project', '.git/config': 'refused', '.ruimte/project.json': 'refused' });
            expect(() => api.git.openDiff('notes.md', { stagd: true } as object)).toThrow('git.openDiff has no option "stagd", did you mean "staged"?');
            expect(openedDiff()).toEqual(last);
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
            const world = await open({}, { nodes: [{ id: 'far-1', kind: 'terminal', title: 'Far', text: '', at: { x: 4000, y: 4000 } }] });
            const { api, createElement: h } = world;
            const View = () => {
                const area = api.useCanvasView((view) => `${view.visible.width}x${view.visible.height} ${view.zoom} ${view.gesture}`);

                return h('p', null, `${area} ${api.useInView({ id: 'note-1' })} ${api.useInView({ id: 'far-1' })}`);
            };
            const screen = await world.render(View);

            expect(screen.text()).toBe('1280x800 1 none true false');
        });

        test('throws for a key a define or a call of host does not have, and takes an object of a class as it is', async () => {
            const { api } = await open({});
            const lazy = async () => ({ default: () => null });
            const typo = <Options>(options: object): Options => options as Options;

            class Loads {
                readonly id = 'loads';
                readonly title = 'Loads';
                readonly component = lazy;
                readonly seen = new Set<string>();
            }

            expect(() => api.definePanel(typo({ id: 'list', titel: 'List', component: lazy }))).toThrow(
                'definePanel list has no option "titel", did you mean "title"?'
            );
            expect(() => api.defineNode(typo({ id: 'list', title: 'List', component: lazy, size: { width: 1, depth: 2 } }))).toThrow(
                'defineNode list has no option "size.depth"'
            );
            expect(() => api.host.notify('Done', typo({ tones: 'error' }))).toThrow('host.notify has no option "tones", did you mean "tone"?');
            expect(() => api.definePanel(new Loads())).not.toThrow();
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
            expect(await api.storage.computer.keys()).toStrictEqual({ ok: true, value: ['count'] });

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
            expect(await api.storage.machine.set('other', 1)).toStrictEqual({ ok: true, value: undefined });
            // Each scope its own keys, though the machine holds both.
            expect(await api.storage.machine.keys()).toStrictEqual({ ok: true, value: ['count', 'other'] });
            expect(await api.storage.project.keys()).toStrictEqual({ ok: true, value: ['count'] });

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
            const refused = await api.agents.run('Hi');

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

        test('keeps a field for this machine there, with a number and a time, and throws for a field that cannot hold its default', async () => {
            const world = await open({});
            const { api, createElement: h } = world;

            api.defineExtensionSettings({
                fields: [
                    { key: 'at', type: 'time', label: 'At', default: '17:30', scope: 'machine' },
                    { key: 'hours', type: 'number', label: 'Hours', default: 8, min: 1, max: 24, scope: 'machine' }
                ]
            });

            const Chosen = () => h('p', null, `${api.useSetting<string>('at')} ${api.useSetting<number>('hours') + 1}`);
            const screen = await world.render(Chosen);

            await screen.until(() => screen.text() === '17:30 9');
            await world.chooseMachineSetting('at', '09:00');
            await world.chooseMachineSetting('hours', 4);
            await screen.until(() => screen.text() === '09:00 5');

            // What the extension stores itself is another matter than what a person chose.
            expect(await api.storage.machine.keys()).toStrictEqual({ ok: true, value: [] });
            expect(() => api.defineExtensionSettings({ fields: [{ key: 'at', type: 'time', label: 'At', default: '25:00' }] })).toThrow(TypeError);
            expect(() => api.defineExtensionSettings({ fields: [{ key: 'n', type: 'number', label: 'N', default: 0, min: 1 }] })).toThrow(TypeError);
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
            await expect(open({}, { proposed: ['viewAccessory'], provenance: 'installed' })).rejects.toThrow(
                'This extension uses a part of Ruimte that is not final yet (viewAccessory). It works while its author develops it, and an installed extension cannot use it.'
            );
        });

        test('takes an installed extension whose manifest still names parts under proposed that are final by now', async () => {
            const world = await open(
                { ...LANGUAGES, ...MARKS },
                {
                    proposed: ['languages', 'editorDecorations', 'terminalProfiles', 'launchSources', 'notificationChannels'],
                    provides: { languages: ['probe'], editorDecorations: ['probe'] },
                    provenance: 'installed'
                }
            );

            world.api.defineLanguage({ id: 'probe', name: 'Probe', extensions: ['probe'], grammar: 'assets/probe.tmLanguage.json' });

            expect(world.languageOf(`${SEED.project.folder}/rules.probe`)).toBe('probe');
            expect(() => world.api.defineEditorDecoration({ id: 'probe', provide: () => [] })).not.toThrow();
        });

        test('shows a title in the language a person reads, again in the next one they pick, and in English for a word that language has not', async () => {
            const world = await open({});
            const place = { at: { x: 0, y: 0 } };
            const titles = () => ['panel', 'onlyEnglish', 'plain'].map((id) => world.slot(id, 'canvasMenu', place));

            world.api.defineAction({ id: 'panel', title: { t: 'panel' }, slots: { canvasMenu: true }, run: () => undefined });
            world.api.defineAction({
                id: 'onlyEnglish',
                title: 'Never shown',
                slots: { canvasMenu: () => ({ title: { t: 'onlyEnglish' } }) },
                run: () => undefined
            });
            world.api.defineAction({ id: 'plain', title: 'As written', slots: { canvasMenu: true }, run: () => undefined });

            expect(titles()).toEqual(['Probe panel', 'Said in English', 'As written']);

            await world.setLanguage('nl');

            expect(titles()).toEqual(['Proefpaneel', 'Said in English', 'As written']);

            await world.setLanguage('en');

            expect(titles()).toEqual(['Probe panel', 'Said in English', 'As written']);
        });

        test('covers the files of a language of its own by extension and by name, and refuses a grammar outside its pack', async () => {
            const world = await open(LANGUAGES, { provides: { languages: ['probe', 'other', 'Other'] }, provenance: 'installed' });
            const probe = { id: 'probe', name: 'Probe', extensions: ['probe'], filenames: ['Probefile'], grammar: 'assets/probe.tmLanguage.json' };

            world.api.defineLanguage(probe);

            expect(world.languageOf(`${SEED.project.folder}/rules.PROBE`)).toBe('probe');
            expect(world.languageOf(`${SEED.project.folder}/sub/Probefile`)).toBe('probe');
            expect(world.languageOf(`${SEED.project.folder}/notes.md`)).toBeNull();
            expect(() => world.api.defineLanguage({ ...probe, id: 'other', grammar: '../other.json' })).toThrow(TypeError);
            expect(() => world.api.defineLanguage({ ...probe, id: 'Other' })).toThrow(TypeError);
            expect(() => world.api.defineLanguage({ ...probe, id: 'other', extensions: [], filenames: [] })).toThrow(TypeError);
        });

        test('covers no file with a language without languages.provide and the language listed', async () => {
            const probe = { id: 'probe', name: 'Probe', extensions: ['probe'], grammar: 'assets/probe.tmLanguage.json' };
            const listed: WorldSeed = { provides: { languages: ['probe'] } };

            for (const [permissions, seed, refused] of [
                [{}, listed, `${NAME} did not ask for the permission languages.provide in its manifest`],
                [LANGUAGES, {}, 'defineLanguage got probe, which manifest.json does not list under provides.languages']
            ] as const) {
                const world = await open(permissions, seed);

                expect(() => world.api.defineLanguage(probe)).toThrow(refused);
                expect(world.languageOf(`${SEED.project.folder}/rules.probe`)).toBeNull();
            }
        });

        test('marks lines in the margin of an open file, told only which file, and is asked again after it says they changed until the editor goes', async () => {
            const world = await open(MARKS, {
                provides: { editorDecorations: ['probe'] },
                provenance: 'installed',
                files: { 'src/app.ts': '\n'.repeat(9) }
            });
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
                provide: (file, { project }) => {
                    told.push([file, project.id]);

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

            // The file has ten lines: a mark that starts past them goes, and one that ends past them stops at the last.
            found = [
                { line: 9, endLine: 40, kind: 'error' },
                { line: 11, kind: 'error' }
            ];
            decoration.refresh();
            await shows([{ line: 9, endLine: 10, kind: 'error' }]);

            expect(told).toEqual([
                [FILE, SEED.project.id],
                [FILE, SEED.project.id]
            ]);

            await editor.close();
            decoration.refresh();

            expect(told).toHaveLength(2);
        });

        test('takes the marks of a decoration that fails out of the margin, and leaves those of another', async () => {
            const world = await open(MARKS, {
                provides: { editorDecorations: ['steady', 'breaks', 'waits'] },
                provenance: 'installed',
                files: { 'src/app.ts': 'export {};\n' }
            });
            let broken = false;

            world.api.defineEditorDecoration({ id: 'steady', provide: () => [{ line: 1, kind: 'info' }] });

            const breaks = world.api.defineEditorDecoration({
                id: 'breaks',
                provide: () => {
                    if (broken) {
                        throw new Error('The linter is gone');
                    }

                    return [{ line: 2, kind: 'error' }];
                }
            });

            // One that never answers holds up no other.
            world.api.defineEditorDecoration({ id: 'waits', provide: () => new Promise(() => undefined) });

            const screen = await world.render(() => world.createElement('p', null, 'open'));
            const editor = await world.openEditor('src/app.ts');

            await screen.until(() => editor.marks().length === 2);

            broken = true;
            breaks.refresh();
            await screen.until(() => editor.marks().length === 1);

            expect(editor.marks()).toEqual([{ line: 1, endLine: 1, kind: 'info' }]);
        });

        test('marks nothing in the margin without editorDecorations.provide and the decoration listed', async () => {
            const decoration = { id: 'probe', provide: (): Client.EditorDecoration[] => [{ line: 1, kind: 'info' }] };
            const listed: WorldSeed = { provides: { editorDecorations: ['probe'] } };

            for (const [permissions, seed, refused] of [
                [{}, listed, `${NAME} did not ask for the permission editorDecorations.provide in its manifest`],
                [MARKS, {}, 'defineEditorDecoration got probe, which manifest.json does not list under provides.editorDecorations']
            ] as const) {
                const world = await open(permissions, seed);

                expect(() => world.api.defineEditorDecoration(decoration)).toThrow(refused);
                expect((await world.openEditor('src/app.ts')).marks()).toEqual([]);
            }
        });

        test('reads what a person selected in the editor they were in last, until it closes, and nothing of a file it could not read', async () => {
            const world = await open(
                { 'editor.read': 'Explains what you select' },
                { files: { 'src/app.ts': 'export {};\nconst a = 1;\n', 'notes.md': 'Hi', '.git/config': 'secret' } }
            );
            const drawn: (Client.EditorSelection | null)[] = [];
            const Selected = () => {
                const selection = world.api.useEditorSelection();

                if (drawn.at(-1) !== selection) {
                    drawn.push(selection);
                }

                return world.createElement('p', null, JSON.stringify(selection));
            };
            const screen = await world.render(Selected);
            const shows = (selection: Client.EditorSelection | null) => screen.until(() => screen.text() === JSON.stringify(selection));

            expect(screen.text()).toBe('null');

            const app = await world.openEditor('src/app.ts');

            await app.select({ line: 1, column: 8 }, { line: 2, column: 6 });

            const selected = { path: 'src/app.ts', line: 1, column: 8, endLine: 2, endColumn: 6, text: '{};\nconst' };

            await shows(selected);

            const count = drawn.length;

            await app.select({ line: 1, column: 8 }, { line: 2, column: 6 });

            expect(drawn).toHaveLength(count);

            const notes = await world.openEditor('notes.md');

            await notes.select({ line: 1, column: 1 }, { line: 1, column: 3 });
            await shows({ path: 'notes.md', line: 1, column: 1, endLine: 1, endColumn: 3, text: 'Hi' });
            await (await world.openEditor('.git/config')).select({ line: 1, column: 1 }, { line: 1, column: 7 });

            expect(screen.text()).not.toContain('secret');

            await notes.close();

            expect(screen.text()).not.toContain('"Hi"');
        });

        test('tells a slot of an editor what is selected there only with editor.read', async () => {
            const selection = { path: 'src/app.ts', line: 1, column: 1, endLine: 1, endColumn: 7, text: 'export' };

            for (const [permissions, told] of [
                [{ 'editor.read': 'Explains what you select' }, { selection }],
                [{}, {}]
            ] as const) {
                const world = await open(permissions);
                const ran: object[] = [];

                world.api.defineAction({
                    id: 'explain',
                    title: 'Explain',
                    slots: { editorToolbar: true, editorMenu: true },
                    run: (context) => void ran.push('selection' in context ? { selection: context.selection } : {})
                });

                for (const place of ['editorToolbar', 'editorMenu'] as const) {
                    await world.run('explain', place, { ...SLOT_CONTEXTS[place], selection });
                }

                expect(ran).toEqual([told, told]);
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
            const changed = { env: { PORT: null } };

            expect(await world.api.launches.create(added)).toStrictEqual({ ok: true, value: { id: 'web' } });
            expect(await world.api.launches.edit({ id: 'web' }, changed)).toStrictEqual({ ok: true, value: undefined });
            expect(asked).toEqual([added, { ...changed, launch: { id: 'web' } }]);
        });

        test('reads what a chat runs on and that something waits in it through the machine, which is handed the chat it named', async () => {
            const asked: unknown[] = [];
            const state = {
                id: 'chat-1',
                title: 'Import',
                provider: 'claude',
                model: 'sonnet',
                mode: 'supervised' as const,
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

            expect(await world.api.chats.inspect({ id: 'chat-1' })).toEqual({ ok: true, value: state });
            expect(asked).toEqual([{ chat: { id: 'chat-1' } }]);
        });

        test('answers a screenshot of a machine that names where the picture is instead of the picture as unavailable', async () => {
            const world = await open(
                { 'devices.read': 'Takes screenshots' },
                { actions: { 'device.screenshot': () => ({ node: { id: 'device-1' }, path: '/tmp/shot.png', width: 390, height: 844 }) } }
            );
            const shot = await world.api.devices.screenshot({ id: 'device-1' });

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

        test('ends a watch once the window goes to another project, also for when it comes back', async () => {
            const world = await open({ 'files.read': 'Reads' });
            const heard: string[] = [];

            expect(await world.api.files.watch('notes', () => void heard.push('first'))).toMatchObject({ ok: true });
            await world.goTo({ id: 'project-b', name: 'B', folder: '/work/b' });
            await world.goTo(SEED.project);
            await world.fileChanged('notes/today.md');
            expect(heard).toEqual([]);

            expect(await world.api.files.watch('notes', () => void heard.push('second'))).toMatchObject({ ok: true });
            await world.fileChanged('notes/today.md');
            expect(heard).toEqual(['second']);
        });

        test('tells every listener by itself, also after one that throws and one that refuses', async () => {
            const world = await open(
                { 'files.read': 'Reads', 'launches.read': 'Reads' },
                { views: [SEED.view, { id: 'other', kind: 'drawing', name: 'Other' }] }
            );
            const { api } = world;
            const heard: string[] = [];
            const broken = (): never => {
                throw new Error('Broken');
            };
            const refusing = async (): Promise<void> => broken();
            const Follows = () => {
                api.useEvent('launch.status', broken);
                api.useServerEvent('said', broken);
                api.useServerEvent('said', () => void heard.push('useServerEvent'));

                return null;
            };

            await world.render(Follows);

            for (const listener of [broken, refusing]) {
                api.onEvent('view.opened', listener);
                api.onEvent('launch.status', listener);
                api.onServerEvent('said', listener);
                api.storage.computer.watch('count', listener);
                api.storage.machine.watch('count', listener);
                await api.files.watch('notes', listener);
            }

            api.onEvent('view.opened', () => void heard.push('view.opened'));
            api.onEvent('launch.status', () => void heard.push('launch.status'));
            api.onServerEvent('said', () => void heard.push('onServerEvent'));
            api.storage.computer.watch('count', () => void heard.push('computer'));
            api.storage.machine.watch('count', () => void heard.push('machine'));
            await api.files.watch('notes', () => void heard.push('files'));

            api.views.open({ id: 'other' });
            await world.fromMachine('launch.status', { launch: { id: 'launch-1' }, state: 'running', exitCode: null });
            await world.fromServerEvent('said', null);
            expect(await api.storage.computer.set('count', 1)).toMatchObject({ ok: true });
            await world.fromServer({ storage: 'count', value: 1 });
            await world.fileChanged('notes/today.md');

            expect(heard.toSorted()).toEqual(['computer', 'files', 'launch.status', 'machine', 'onServerEvent', 'useServerEvent', 'view.opened']);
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

        test('picks the folder the person picks, none when they cancel, and none where no dialog can', async () => {
            // The browser first: a desktop app stays in the page until the scenario ends.
            const browser = await open({});

            expect(await browser.api.host.pickFolder()).toStrictEqual({
                ok: false,
                error: { code: 'unavailable', message: 'Picking a folder needs the desktop app' }
            });

            const picked = await open({}, { dialogs: { save: null, pick: null, folder: '/Users/me/plans' } });

            expect(await picked.api.host.pickFolder()).toStrictEqual({ ok: true, value: '/Users/me/plans' });

            const canceled = await open({}, { dialogs: { save: null, pick: null, folder: null } });

            expect(await canceled.api.host.pickFolder('/Users/me')).toStrictEqual({ ok: true, value: null });
        });

        test('opens an address outside Ruimte, and the settings', async () => {
            const world = await open({});

            world.api.host.openUrl('https://ruimte.app/docs');

            expect(world.opened()).toEqual(['https://ruimte.app/docs']);

            world.api.host.openSettings();

            expect(world.opened()).toEqual(['https://ruimte.app/docs', 'settings']);
        });

        test('goes to a node it reveals, on the canvas in front or on another one', async () => {
            const world = await open({}, { nodes: [{ id: 'far-1', kind: 'terminal', title: 'Far', text: '', view: 'view-2' }] });

            const screen = await world.render(() => null);

            world.api.canvas.reveal(REF);

            expect(world.inFront()).toBe(SEED.view.id);

            world.api.canvas.reveal({ id: 'far-1' });
            await screen.until(() => world.inFront() === 'view-2');

            expect(world.revealed()).toEqual([REF.id, 'far-1']);
        });

        test('gives the files of an extension an icon of its pack, whatever the case of the name', async () => {
            const world = await open({});

            world.api.defineFileIcon({ extensions: ['probe'], path: 'assets/probe.svg' });

            expect(await world.fileIcon('src/rules.probe')).toBe('assets/probe.svg');
            expect(await world.fileIcon('src/RULES.PROBE')).toBe('assets/probe.svg');
            expect(await world.fileIcon('src/probe.ts')).toBeNull();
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
                { ok: false, error: { code: 'unavailable', message: 'Only a drawing, a diagram or a canvas of those renders to svg' } },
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

        test('draws markdown out of a string, without a permission', async () => {
            const { api, createElement: h, render } = await open({});
            const screen = await render(() => h(api.Markdown, { text: 'Ship on Friday.' }));

            await screen.until(() => screen.text().includes('Ship on Friday.'));
        });

        test('takes an icon by its name wherever a component takes one', async () => {
            const { createElement: h, render, ui } = await open({});
            const screen = await render(() =>
                h(
                    'div',
                    null,
                    h(ui.Icon, { icon: 'clock' }),
                    h(ui.Pill, { icon: 'clock', children: 'Slow' }),
                    h(ui.Banner, { icon: 'clock', tone: 'neutral', placement: 'inline', message: 'Waits' }),
                    h(ui.EmptyState, { icon: 'clock', children: 'Nothing yet' }),
                    h(ui.IconButton, { icon: 'clock', label: 'Later', tooltip: false })
                )
            );

            await screen.until(() => screen.count('svg') === 5);
            expect(screen.text()).toContain('Slow');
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

        test('prints through the system dialog and answers once, as printed or as false for a dialog the person closed', async () => {
            const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
            const printing = await open({}, { printer: { pdf, dialog: 'print' } });

            expect(await printing.api.host.print({ html: '<h1>Report</h1>' }, { theme: 'light', page: { size: 'Letter' } })).toStrictEqual({
                ok: true,
                value: true
            });

            const canceling = await open({}, { printer: { pdf, dialog: 'cancel' } });

            expect(await canceling.api.host.print({ html: '<h1>Report</h1>' })).toStrictEqual({ ok: true, value: false });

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

            world.api.onEvent('view.opened', ({ view }) => void heard.push(view?.id ?? null));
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

        test('changes the canvas in front with canvas.write and a view with views.write, and tells what listens of each node and view it adds, changes and removes', async () => {
            const world = await open({ ...ALL, 'views.write': 'Renames' }, { nodes: [{ id: 'shell-1', kind: 'terminal', title: 'Shell', text: '' }] });
            const { api, createElement: h } = world;
            const heard: string[] = [];
            const stops = [
                api.onEvent('node.added', ({ node }) => void heard.push(`added ${node.kind}`)),
                api.onEvent('node.changed', ({ node }) => void heard.push(`changed ${node.id} ${node.title}`)),
                api.onEvent('node.removed', ({ node }) => void heard.push(`removed ${node.id}`)),
                api.onEvent('view.added', ({ view }) => void heard.push(`view added ${view.kind} ${view.name}`)),
                api.onEvent('view.changed', ({ view }) => void heard.push(`view changed ${view.id} ${view.name} ${view.icon}`)),
                api.onEvent('view.removed', ({ view }) => void heard.push(`view removed ${view.id}`))
            ];
            const file = await api.canvas.createFile('notes.md');
            const page = await api.canvas.createBrowser('https://ruimte.app');
            const note = await api.canvas.createNote('Hi');

            if (!file.ok || !page.ok || !note.ok) {
                throw new Error('A node was not made');
            }

            expect(await api.canvas.update(REF, { title: 'Renamed' })).toStrictEqual({ ok: true, value: undefined });
            expect(await api.canvas.writeNote(note.value, 'Hello')).toStrictEqual({ ok: true, value: undefined });
            expect(await api.canvas.arrange([REF, { id: 'shell-1' }], 'row')).toStrictEqual({ ok: true, value: undefined });
            expect(await api.canvas.link(REF, { id: 'shell-1' })).toStrictEqual({ ok: true, value: undefined });
            expect(await api.canvas.unlink(REF, { id: 'shell-1' })).toStrictEqual({ ok: true, value: undefined });
            expect(await api.views.rename({ id: SEED.view.id }, 'Board')).toStrictEqual({ ok: true, value: undefined });
            expect(await api.views.setIcon({ id: SEED.view.id }, 'rocket')).toStrictEqual({ ok: true, value: undefined });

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

            await screen.unmount();
            await api.canvas.remove([file.value]);

            const spare = await api.views.create({ kind: 'canvas', name: 'Spare' });

            if (!spare.ok) {
                throw new Error('No canvas was made');
            }

            await world.removeView(spare.value.id);

            expect(heard).toEqual(
                expect.arrayContaining([
                    'added file',
                    'added browser',
                    'added note',
                    'changed note-1 Renamed',
                    `removed ${file.value.id}`,
                    `view changed ${SEED.view.id} Board null`,
                    `view changed ${SEED.view.id} Board rocket`,
                    'view added canvas Spare',
                    `view removed ${spare.value.id}`
                ])
            );

            for (const stop of stops) {
                stop();
            }

            const told = heard.length;

            await api.canvas.createNote('Unheard');

            expect(heard).toHaveLength(told);
        });

        test('removes a view only once the person said yes, and tells what listens', async () => {
            const permissions = { ...ALL, 'views.write': 'Removes', 'context.read': 'Lists' };
            const views = [{ id: 'sketch', kind: 'drawing', name: 'Sketch' }];
            const kept = await open(permissions, { views, declines: true });
            const ids = async ({ api }: ClientWorld) => {
                const listed = await api.views.list();

                return listed.ok ? listed.value.map((view) => view.id) : listed.error.code;
            };

            expect(await kept.api.views.remove({ id: 'sketch' })).toStrictEqual({ ok: true, value: false });
            expect(await ids(kept)).toEqual([SEED.view.id, 'sketch']);

            const world = await open(permissions, { views });
            const heard: string[] = [];
            const stop = world.api.onEvent('view.removed', ({ view }) => void heard.push(view.id));

            expect(await world.api.views.remove({ id: 'sketch' })).toStrictEqual({ ok: true, value: true });
            expect(await ids(world)).toEqual([SEED.view.id]);
            expect(heard).toEqual(['sketch']);
            expect(await world.api.views.remove({ id: 'sketch' })).toMatchObject({ ok: false, error: { code: 'not-found' } });
            stop();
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

            expect(await world.api.agents.run('Hi')).toStrictEqual({ ok: true, value: { text: 'Hello there' } });
            expect(summaries(listed)).toEqual(['chat-1 claude none']);
            expect(await world.api.chats.send({ id: 'chat-1' }, 'Go on')).toStrictEqual({ ok: true, value: HOLDS.sent });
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

        test('answers the item a person picked, also among items that read the same', async () => {
            const world = await open({}, { person: { prompt: '', pick: 1, overlay: null } });
            const items = [{ id: 'first' }, { id: 'second' }, { id: 'third' }];

            expect(await world.api.host.pick({ title: 'Which?', items, label: () => 'main' })).toBe(items[1]!);
            expect(await world.api.host.pick({ title: 'Which?', items: [], label: () => 'main' })).toBeNull();
        });

        test('closes the panel of its handle alone, and leaves the one a person has in front', async () => {
            const world = await open({});
            const [one, other] = ['one', 'other'].map((id) => world.api.definePanel({ id, title: id, component: LAZY }));

            one!.open();
            expect(world.panel()).toBe('one');
            other!.open();
            one!.close();
            expect(world.panel()).toBe('other');
            other!.close();
            expect(world.panel()).toBeNull();
        });
    });
}
