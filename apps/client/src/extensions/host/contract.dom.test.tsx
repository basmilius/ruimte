import { afterEach, expect } from 'bun:test';
import { useChats, useProvidersStore } from '@adecore/agents-react/state';
import { FakeEditor } from '@adecore/editor/fake';
import { FileIcon } from '@adecore/ui';
import {
    REQUEST_SCHEMAS,
    type ArtifactSummary,
    type ChatSubagentItem,
    type ExtensionManifest,
    type ProjectView,
    type RequestMap,
    type RequestType
} from '@ruimte/contracts';
import { base64Of } from '@ruimte/contracts/base64';
import { parseExtensionActionInput, type ExtensionActionName } from '@ruimte/contracts/extension-actions';
import { ExtensionError, extensionActionOutputToWire, extensionProjectPath } from '@ruimte/contracts/extension-client';
import { contextSelection } from '@ruimte/contracts/extension-context';
import { extensionValueFromJson, extensionValueToJson } from '@ruimte/contracts/extension-project-calls';
import { definedLanguageOf, extensionRunRefusal } from '@ruimte/contracts/extension-providers';
import { machineSettingKey, projectSettingKey } from '@ruimte/contracts/extension-storage';
import type { DesktopBridge } from '@ruimte/desktop-bridge';
import i18next from 'i18next';
import { act, createElement, type ComponentType, type ReactElement } from 'react';
import { runAction } from '@/extensions/action-runs';
import { DECORATION_COLORS, useEditorDecorations } from '@/extensions/editor-decorations';
import { useEditorSelectionSource } from '@/extensions/editor-selection';
import { clientApiFor, type LoadedExtension } from '@/extensions/host/client-api';
import * as ui from '@/extensions/host/extension-ui';
import { useHostDialog, useOverlays } from '@/extensions/host/host-dialog-state';
import { forgetExtension, registerExtension } from '@/extensions/host/runtime';
import { speak } from '@/extensions/host/words';
import { baseContext, nodeInfoOf, resolveSlot } from '@/extensions/slots';
import { provideViewFocus } from '@/extensions/view-focus';
import { provideRender } from '@/render-port/render-port';
import { exportDocument } from '@/render/export';
import { RenderStage } from '@/render/stage';
import { defaultCanvases, focusedCanvas } from '@/state/canvas';
import type { CanvasNode } from '@/state/canvas-model';
import { currentEndpointId } from '@/state/current-endpoint';
import { useDocument } from '@/state/document';
import { showDrawnChat } from '@/state/drawn-chat-shows';
import { useContributions } from '@/state/extension-registry';
import { useFiles } from '@/state/files';
import { endpointKey } from '@/state/keys';
import { onNodeActivated } from '@/state/node-activation';
import { useProject } from '@/state/project';
import { useSessions } from '@/state/sessions';
import { useSnoozes } from '@/state/snooze';
import { useTheme as useUiTheme } from '@/state/theme';
import { useToasts } from '@/state/toasts';
import { useUi } from '@/state/ui';
import { TransportError } from '@/transport';
import type { Connection } from '@/workspace/connections';
import { useWindow } from '@/workspace/window';
import {
    clientContract,
    clientProjectWorld,
    NAME,
    SEED,
    type ClientWorld,
    type ContractScreen,
    type DefinedKind,
    type OpenClientWorld,
    type SeedNode
} from '../../../../../extensions/poc/contract/contract/client';
import { assertOpenToGit, worldFiles } from '../../../../../extensions/poc/contract/contract/files';
import {
    chatAnswers,
    contentsNamedBy,
    HOLDS,
    machineAnswers,
    projectContract,
    repositoryAnswers
} from '../../../../../extensions/poc/contract/contract/project';
import type { NewView } from '../../../../../packages/extension/project';
import { chatInfoOf } from '../../../testing/chat-info';
import { clickOn, mount, until, type Mounted } from '../../../testing/dom';
import { installDesktop, removeDesktop } from '../../../testing/dom-helpers';
import { connectFakeMachine, FakeMachine } from '../../../testing/fake-machine';
import { fakeProvider } from '../../../testing/fake-provider';
import { playedCanvas } from '../../../testing/played-canvas';
import { playedSheets } from '../../../testing/played-sheets';
import { emptyCanvas } from '../../../testing/project-fixtures';
import { outsideAct, TurnClock } from '../../../testing/render-stage';

const ID = 'poc.contract';
const themeBefore = useUiTheme.getState().resolved;
const mounts: Mounted[] = [];
let disconnect: (() => void) | null = null;
let stopAnswering: (() => void) | null = null;
let stopFocus: (() => void) | null = null;
let restoreClipboard: (() => void) | null = null;
let stopToasts: (() => void) | null = null;
let stopOpening: (() => void) | null = null;

afterEach(async () => {
    for (const mounted of mounts.splice(0)) {
        await mounted.unmount();
    }

    disconnect?.();
    disconnect = null;
    stopAnswering?.();
    stopAnswering = null;
    useWindow.getState().show({ kind: 'start' });
    forgetExtension(ID);
    removeDesktop();
    provideRender(exportDocument);
    restoreClipboard?.();
    restoreClipboard = null;
    stopToasts?.();
    stopToasts = null;
    stopOpening?.();
    stopOpening = null;
    delete document.documentElement.dataset.theme;
    useUiTheme.setState({ resolved: themeBefore });
    useChats.setState({ byKey: {}, statusByKey: {}, activityByKey: {} });
    useSessions.setState({ byKey: {} });
    useSnoozes.setState({ byKey: {} });
    useProvidersStore.setState({ byScope: {} });

    for (const key of Object.keys(localStorage).filter((each) => each.startsWith(`ruimte.extension.${ID}.`))) {
        localStorage.removeItem(key);
    }

    if (i18next.language !== 'en') {
        await act(async () => void (await i18next.changeLanguage('en')));
    }
});

/*
 * The browser's async clipboard, as the window has it: each entry a rich copy wrote, and what it does with one. It
 * refuses as a window without focus does, or holds no picture, as `ClipboardItem.supports` says.
 */
function installClipboard(behavior: 'refused' | 'unavailable' | undefined): Record<string, Blob>[] {
    // A second world in one test starts from the window's own clipboard, so the first one's fake is never what comes back.
    restoreClipboard?.();

    const copies: Record<string, Blob>[] = [];
    const descriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const itemBefore = (globalThis as { ClipboardItem?: unknown }).ClipboardItem;

    class Item {
        readonly entries: Record<string, Blob>;

        constructor(entries: Record<string, Blob>) {
            this.entries = entries;
        }

        static supports(type: string): boolean {
            return behavior !== 'unavailable' || type !== 'image/png';
        }
    }

    Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
            write: async (items: Item[]) => {
                if (behavior === 'refused') {
                    throw new DOMException('Document is not focused.', 'NotAllowedError');
                }
                copies.push(...items.map((item) => item.entries));
            },
            writeText: async () => undefined
        }
    });
    (globalThis as { ClipboardItem?: unknown }).ClipboardItem = Item;
    restoreClipboard = () => {
        if (descriptor === undefined) {
            delete (navigator as { clipboard?: unknown }).clipboard;
        } else {
            Object.defineProperty(navigator, 'clipboard', descriptor);
        }
        (globalThis as { ClipboardItem?: unknown }).ClipboardItem = itemBefore;
    };

    return copies;
}

function entryOf(action: string) {
    const entry = useContributions.getState().slotEntries.find((each) => each.id === `${ID}/${action}`);

    if (entry === undefined) {
        throw new Error(`No action ${action}`);
    }

    return entry;
}

// The places of a context that hold nodes, as the test host reads them; a view's `target` is no node.
const NODE_PLACES = new Set(['node', 'nodes', 'from', 'to']);

/* What the client host tells a slot: the base context and each node it was handed, as it is now. */
function contextOf(extra: object): Record<string, unknown> {
    const nodes = (value: unknown): unknown =>
        Array.isArray(value) ? value.map(nodes) : typeof value === 'object' && value !== null && 'id' in value ? nodeInfoOf(String(value.id)) : value;

    return { ...baseContext(), ...Object.fromEntries(Object.entries(extra).map(([key, value]) => [key, NODE_PLACES.has(key) ? nodes(value) : value])) };
}

function screenOf(mounted: Mounted): ContractScreen {
    return {
        text: () => mounted.host.textContent ?? '',
        count: (selector) => mounted.host.querySelectorAll(selector).length,
        click: async (label) => {
            await until(() => [...mounted.host.querySelectorAll('button')].some((button) => button.textContent === label));
            await clickOn([...mounted.host.querySelectorAll('button')].find((button) => button.textContent === label) ?? null);
        },
        unmount: () => mounted.unmount(),
        until: (check) =>
            until(() => {
                try {
                    return check() !== false;
                } catch {
                    return false;
                }
            })
    };
}

function viewOf(node: SeedNode | typeof SEED.node): string {
    return 'view' in node && node.view !== undefined ? node.view : SEED.view.id;
}

function throughJson<Value>(value: Value): Value {
    return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as Value);
}

function canvasNodeOf(node: SeedNode): CanvasNode {
    const frame = { id: node.id, x: 0, y: 400, w: 320, h: 200 };

    if (node.kind === 'extension') {
        const raw = {
            kind: 'extension',
            ...frame,
            extension: ID,
            type: node.type,
            data: node.data,
            ...(node.dataVersion === undefined ? {} : { dataVersion: node.dataVersion })
        };

        return { ...frame, kind: 'unknown', title: node.type, raw } as CanvasNode;
    }

    return { ...frame, ...node.at, kind: node.kind, title: node.title, ...(node.color === undefined ? {} : { accent: node.color }) } as CanvasNode;
}

function artifactOf(artifactId: string, title: string): ArtifactSummary {
    return {
        artifactId,
        projectId: SEED.project.id,
        projectName: SEED.project.name,
        title,
        kind: 'other',
        createdAt: 1,
        latest: {
            versionId: `${artifactId}-1`,
            number: 1,
            createdAt: 1,
            files: [{ name: 'a.txt', mime: 'text/plain', size: 1, sha256: 'a' }],
            bytes: 1,
            provenance: { maker: 'agent', machineId: 'machine-1' },
            copiedTo: []
        },
        versionCount: 1,
        totalBytes: 1
    };
}

// Far beyond any test: a snooze only counts while it stands, and no clock runs here to end it.
const SNOOZED_UNTIL = 4_102_444_800_000;

function subagentOf(id: string, child: string | undefined): ChatSubagentItem {
    return {
        id,
        kind: 'subagent',
        turnId: null,
        createdAt: 1,
        toolUseId: `spawn-${id}`,
        description: id,
        subagentType: null,
        prompt: null,
        background: false,
        status: 'running',
        startedAt: 1,
        finishedAt: null,
        summary: null,
        result: null,
        usage: null,
        lastTool: null,
        itemsTruncated: false,
        ...(child === undefined ? {} : { childId: child })
    };
}

/* What the machine reports of each seeded agent, in the stores the client keeps it in: a chat's thread, a terminal's session and a snooze. */
function seedAgents(nodes: readonly SeedNode[]): void {
    const endpointId = currentEndpointId();

    for (const node of nodes) {
        if (node.kind === 'extension' || node.agent === undefined) {
            continue;
        }

        const { agent } = node;
        const key = endpointKey(endpointId, node.id);
        const status = agent.doing === 'turn' ? 'running' : 'needs-you';

        if (node.kind === 'chat') {
            const items = (agent.subagents ?? []).map((kid, index) => subagentOf(`${node.id}-kid-${index}`, kid.node));
            const structure = Object.fromEntries(items.map((item) => [item.id, item]));
            const row = { info: chatInfoOf(node.id, { provider: agent.provider, status }), items: structure, structure, order: items.map((item) => item.id) };

            useChats.setState((state) => ({
                byKey: { ...state.byKey, [key]: row },
                statusByKey: { ...state.statusByKey, [key]: row },
                activityByKey: { ...state.activityByKey, [key]: row }
            }));
        } else {
            const cli = { kind: agent.provider, agentSessionId: 'a1', transcriptPath: null, status, live: true, updatedAt: 0 } as const;

            useSessions.setState((state) => ({ byKey: { ...state.byKey, [key]: { attached: true, agent: cli } } }));
        }

        if (agent.doing === 'snoozed') {
            useSnoozes.setState((state) => ({ byKey: { ...state.byKey, [key]: SNOOZED_UNTIL } }));
        }
    }
}

/* The real client host of `poc.contract`, on a fake machine that keeps what it is told to store and answers by its own rules. */
const openWorld: OpenClientWorld = async (permissions, seed = {}) => {
    const manifest: ExtensionManifest = {
        id: ID,
        name: NAME,
        version: '0.1.0',
        api: '1.0',
        permissions,
        ...(seed.proposed === undefined ? {} : { proposed: seed.proposed }),
        ...(seed.provides === undefined ? {} : { provides: seed.provides })
    };
    // Linked by its author, which is where a proposed part works, unless a person installed it.
    const installed = seed.provenance === 'installed';
    const dev = seed.proposed !== undefined && !installed;
    const refused = extensionRunRefusal(manifest, installed ? 'installed' : 'dev-link');

    if (refused !== null) {
        throw new Error(refused);
    }

    // Its words come with it, so the surface reads none from a page that has no server.
    const words = {
        en: () => import('../../../../../extensions/poc/contract/locales/en.json'),
        nl: () => import('../../../../../extensions/poc/contract/locales/nl.json')
    };
    const extension: LoadedExtension = { manifest, base: '/', disposers: [], settings: null, words, ...(dev ? { dev } : {}) };
    const sent: { chat: string; text: string }[] = [];
    const machine = new FakeMachine();
    const stored = new Map<string, unknown>();
    // What a write waits for while a scenario holds the machine.
    let held: ReturnType<typeof Promise.withResolvers<void>> | null = null;
    const before = useToasts.getState().toasts.length;
    // What a person saw of each toast that began as progress, by its id in the store.
    const toasts: (ReturnType<ClientWorld['toasts']>[number] & { id: string })[] = [];
    stopToasts?.();
    stopToasts = useToasts.subscribe(({ toasts: shown }) => {
        for (const { id, title, kind } of shown) {
            if (kind === 'progress' && !toasts.some((toast) => toast.id === id)) {
                toasts.push({ id, title, state: 'busy', text: null, reveal: false });
            }
        }

        for (const toast of toasts) {
            const now = shown.find(({ id }) => id === toast.id);

            if (now === undefined) {
                toast.state = toast.state === 'busy' ? 'closed' : toast.state;
            } else if (now.kind !== 'progress') {
                Object.assign(toast, { state: now.kind === 'success' ? 'done' : 'failed', text: now.title, reveal: now.action !== undefined });
            }
        }
    });
    const nodes = [{ ...SEED.node, text: '' }, ...(seed.nodes ?? []).flatMap((node) => (node.kind === 'extension' ? [] : [node]))];
    const stops = new Map<string, () => void>();
    const opened = new Set<string>();
    const typed: { terminal: string; text: string }[] = [];
    const stopped = new Set<string>();
    const asked = Promise.withResolvers<void>();
    const start = Promise.withResolvers<void>();
    // A chat the machine runs, with or without a node, as `chats.read` finds it.
    const chats = new Map(nodes.flatMap((node) => (node.kind === 'chat' ? [[node.id, node.text] as const] : [])));
    // What a request carries and answers crosses as JSON and is checked against its schema, as over a real link.
    const answer = <T extends RequestType>(type: T, run: (payload: RequestMap[T]['payload']) => unknown): void => {
        machine.answer(type, async (payload) => {
            const result = REQUEST_SCHEMAS[type].result.safeParse(JSON.parse(JSON.stringify((await run(throughJson(payload))) ?? null)));

            if (!result.success) {
                throw new TransportError('bad-reply', `The machine answered ${type} in a shape the client does not read`);
            }

            return result.data as RequestMap[T]['result'];
        });
    };

    // What the machine keeps itself, which a window that watches the machine asks for again on its own.
    answer('snooze.list', () => ({
        snoozes: (seed.nodes ?? []).flatMap((node) =>
            node.kind !== 'extension' && node.agent?.doing === 'snoozed' ? [{ projectId: SEED.project.id, nodeId: node.id, until: SNOOZED_UNTIL }] : []
        )
    }));
    answer('provider.list', () => ({ providers: (seed.providers ?? []).map((provider) => fakeProvider(provider.id, provider.name)) }));
    answer('extension.agentRun', async ({ runId }) => {
        asked.resolve();

        // A run that waits ends once it is stopped, as the machine's own run does.
        if (seed.streamEnd === 'waits' && runId !== undefined) {
            const { promise, resolve } = Promise.withResolvers<void>();

            stops.set(runId, resolve);
            await promise;
        }

        return { text: (seed.stream ?? []).join('') };
    });
    answer('chat.list', () => ({
        chats: (seed.nodes ?? []).flatMap((node) =>
            node.kind === 'chat' && node.agent !== undefined
                ? [chatInfoOf(node.id, { provider: node.agent.provider, status: node.agent.doing === 'turn' ? 'running' : 'needs-you' })]
                : []
        )
    }));
    // The windows of a plan as the machine reports them, which the client reads down to what the API promises.
    answer('usage.limits', () => ({
        providers: (seed.limits ?? []).map((limit) => ({
            kind: limit.provider,
            plan: limit.plan,
            checkedAt: 1,
            source: 'probe',
            windows: limit.windows.map((window, index) => ({ id: `window-${index}`, kind: 'session', durationMs: 1, ...window })),
            cost: null,
            unavailable: null
        }))
    }));
    answer('extension.storageGet', ({ key }) => ({ value: stored.get(key) }));
    answer('extension.storageKeys', () => ({ keys: [...stored.keys()].toSorted() }));
    answer('artifact.list', () => ({ artifacts: (seed.artifacts ?? []).map(({ id, title }) => artifactOf(id, title)) }));
    answer('artifact.get', ({ artifactId }) => {
        const { latest, versionCount: _count, totalBytes: _bytes, ...artifact } = artifactOf(artifactId, artifactId);

        return { artifact, versions: [latest], chatPresent: false };
    });
    // As the machine does, it tells every client of the key once it holds it.
    answer('extension.storageSet', async ({ key, value }) => {
        await held?.promise;

        if (value === undefined) {
            stored.delete(key);
        } else {
            stored.set(key, value);
        }

        machine.emit('extension.storageChanged', value === undefined ? { id: ID, key } : { id: ID, key, value });

        return {};
    });
    // The machine's own rule over the nodes of the project: it skips another kind before it reads.
    answer('extension.contextRead', (of) => {
        const seeded = nodes.map((node) => ({ id: node.id, view: viewOf(node), kind: node.kind, title: node.title, text: node.text }));
        const made = Object.values(focusedCanvas().getState().nodes).flatMap(({ id, kind, title, body }) =>
            seeded.every((node) => node.id !== id) ? [{ id, view: SEED.view.id, kind, title, text: body ?? '' }] : []
        );

        return {
            sources: [...seeded, ...made]
                .filter((node) => contextSelection(of)(node.id, node.view) && (of.kind === undefined || node.kind === of.kind))
                .map(({ id, kind, title, text }) => ({ id, kind, title, text }))
        };
    });
    // The calls the machine answers by the handler `server/` reaches too, on the files and the repository of the seed.
    const files = worldFiles(
        new Map(Object.entries(seed.files ?? {}).map(([path, text]) => [path, new TextEncoder().encode(text)])),
        (code, message) => new TransportError(code, message)
    );
    const inFolder = (path: string): string => {
        const full = extensionProjectPath(SEED.project.folder, path);

        if (full === null) {
            throw new TransportError('outside-project', `${path} is outside the project folder`);
        }

        return full === SEED.project.folder ? '' : full.slice(SEED.project.folder.length + 1);
    };
    // A view the machine makes, which reaches the window as a change of the project does.
    const putView = (view: ProjectView, after?: string): { id: string } => {
        const { views } = useDocument.getState();
        const at = after === undefined ? views.length : views.findIndex((each) => each.id === after) + 1;

        useDocument.setState({ views: [...views.slice(0, at), view, ...views.slice(at)] });

        return { id: view.id };
    };
    const machineViews = {
        create(view: NewView): { id: string } {
            if (view.kind === 'file' && files.kindOf(inFolder(view.path)) !== 'file') {
                throw new TransportError('not-found', `${view.path} is not there`);
            }

            return putView({ id: crypto.randomUUID(), name: '', ...view } as ProjectView);
        },
        duplicate({ id }: { id: string }): { id: string } {
            const view = useDocument
                .getState()
                .exportViews()
                .find((each) => each.id === id)!;

            if (view.kind !== 'canvas') {
                throw new TransportError('refused', `${id} is no canvas`);
            }

            const nodes = view.nodes.map((node) => ({ ...node, id: crypto.randomUUID() }));

            return putView({ ...view, id: crypto.randomUUID(), name: `${view.name} copy`, nodes }, id);
        }
    };
    // The chats of the machine, which knows which of them this extension started and what it sent. One it started works.
    const startedChats = new Set<string>();
    const tellEvent = (name: string, payload: object): void => {
        // Only what the window asked it for, as the machine tells it to no one else.
        for (const { id, projectId } of machine.requests('extension.watch').filter((watch) => watch.event === name)) {
            machine.emit('extension.projectEvent', { id, projectId, name, payload: { ...payload } });
        }
    };
    const agentInfoOf = ({ id, kind, title }: (typeof nodes)[number]) => {
        const agent = (seed.nodes ?? []).flatMap((node) => (node.id === id && node.kind !== 'extension' && node.agent !== undefined ? [node.agent] : [])).at(0);
        const works = startedChats.has(id) || agent?.doing === 'turn';

        return {
            id,
            title,
            kind,
            provider: agent?.provider ?? 'claude',
            status: works ? 'running' : agent === undefined ? 'idle' : 'needsYou',
            activity: works ? 'turn' : null
        };
    };
    const refusedChat = (chat: { id: string }): TransportError => new TransportError('refused', `${ID} may not do that to ${chat.id}`);
    const whileIdle =
        (run: () => unknown) =>
        (chat: { id: string }): unknown => {
            if (startedChats.has(chat.id)) {
                throw refusedChat(chat);
            }

            return run();
        };
    const scriptedChats = chatAnswers();
    const playedChats = {
        ...scriptedChats,
        'chats.send': (chat: { id: string }, text: string) => {
            sent.push({ chat: chat.id, text });

            return scriptedChats['chats.send']();
        },
        'chats.unqueue': (chat: { id: string }, turn: { id: string }) => {
            if (sent.length === 0 || turn.id !== HOLDS.sent.turn.id) {
                throw refusedChat(chat);
            }

            return true;
        },
        'chats.stop': (chat: { id: string }) => {
            if (!startedChats.has(chat.id)) {
                throw refusedChat(chat);
            }

            startedChats.delete(chat.id);

            return true;
        },
        'chats.configure': whileIdle(scriptedChats['chats.configure']),
        'chats.compact': whileIdle(scriptedChats['chats.compact']),
        'chats.summarize': whileIdle(scriptedChats['chats.summarize'])
    };
    const kindOfView = (id: string): string | undefined => useDocument.getState().views.find((view) => view.id === id)?.kind;
    /* Ends what runs in a terminal, which has no exit code then; false where nothing ran. */
    const endTerminal = (id: string): boolean => {
        const ran = !stopped.has(id);

        stopped.add(id);

        if (ran) {
            tellEvent('terminal.exited', { terminal: { id }, exitCode: null });
        }

        return ran;
    };
    /* What a chat or a terminal of the project says, or `not-found` for an id of another kind. */
    const textOf = (kind: 'chat' | 'terminal', id: string): string => {
        const text = kind === 'chat' ? chats.get(id) : nodes.find((node) => node.id === id && node.kind === kind)?.text;

        if (text === undefined) {
            throw new TransportError('not-found', `No ${kind} ${id} in this project`);
        }

        return text;
    };
    const projectAnswers: Record<string, ((...args: never[]) => unknown) | undefined> = {
        ...Object.fromEntries(
            Object.entries(repositoryAnswers(seed.changed)).map(([call, run]) => [
                call,
                (...args: unknown[]) => {
                    const options = args.at(-1);

                    if (typeof options === 'object' && options !== null && 'repository' in options) {
                        inFolder(String(options.repository));
                    }

                    assertOpenToGit(SEED.project.folder, contentsNamedBy(call, args), (code, message) => new TransportError(code, message));

                    return (run as (...given: unknown[]) => unknown)(...args);
                }
            ])
        ),
        ...playedChats,
        'database.connections': () => HOLDS.connections,
        ...machineAnswers(),
        'agents.list': () =>
            nodes
                .filter(
                    (node) =>
                        node.kind === 'chat' || (seed.nodes ?? []).some((each) => each.id === node.id && each.kind === 'terminal' && each.agent !== undefined)
                )
                .map(agentInfoOf),
        'chats.read': ({ id }: { id: string }) => ({ text: textOf('chat', id), seq: 0, whole: true }),
        'terminals.read': ({ id }: { id: string }) => textOf('terminal', id),
        'terminals.write': ({ id }: { id: string }, text: string) => {
            if (!opened.has(id)) {
                throw new TransportError('refused', `poc.contract did not open the terminal ${id}, so it cannot type into it`);
            }

            typed.push({ terminal: id, text });
        },
        'terminals.stop': ({ id }: { id: string }) => {
            if (!opened.has(id)) {
                throw new TransportError('refused', `poc.contract did not open the terminal ${id}, so it cannot stop it`);
            }

            return endTerminal(id);
        },
        'terminals.close': ({ id }: { id: string }) => {
            const at = nodes.findIndex((node) => node.id === id);

            if (at < 0) {
                throw new TransportError('not-found', `There is no terminal ${id}`);
            }

            if (!opened.has(id)) {
                throw new TransportError('refused', `poc.contract did not open the terminal ${id}, so it cannot close it`);
            }

            endTerminal(id);
            nodes.splice(at, 1);
            focusedCanvas().setState((state) => ({
                nodes: Object.fromEntries(Object.entries(state.nodes).filter(([each]) => each !== id)),
                order: state.order.filter((each) => each !== id)
            }));
        },
        ...playedCanvas((code, message) => new TransportError(code, message)),
        ...playedSheets(kindOfView, (code, message) => new TransportError(code, message)),
        'views.create': machineViews.create,
        'views.duplicate': machineViews.duplicate,
        'files.search': (text: string, options?: { folder?: string }) => files.search(text, inFolder(options?.folder ?? '.')),
        'files.createFolder': (path: string) => files.createFolder(inFolder(path)),
        'files.rename': (path: string, to: string) => files.rename(inFolder(path), inFolder(to)),
        'files.remove': (path: string) => {
            files.remove(inFolder(path));

            return true;
        }
    };

    answer('extension.projectCall', async ({ call, args }) => {
        const run = projectAnswers[call];

        if (run === undefined) {
            throw new TransportError('unavailable', `This machine does not answer ${call}`);
        }

        return { value: extensionValueToJson(await run(...((extensionValueFromJson(args) ?? []) as never[]))) };
    });

    // A scenario that seeds no files opens and draws one all the same, as one that is there.
    if (seed.files !== undefined) {
        answer('extension.fileCheck', ({ path }) => ({ kind: files.kindOf(inFolder(path)) }));
    }

    // The files of the seed, read whole inside the project as the stage and `<FileDocument>` read them.
    answer('fs.readBytes', ({ path, offset }) => {
        const { bytes, version } = files.read(inFolder(path));

        return { mime: 'text/markdown', size: bytes.byteLength, version, offset, data: base64Of(bytes.subarray(offset)) };
    });
    answer('fs.list', ({ path }) => ({
        path,
        entries: files.list(inFolder(path)).map((entry) => ({
            ...entry,
            path: `${SEED.project.folder}/${entry.path}`,
            size: null,
            mtime: 0,
            hidden: false,
            ignored: false
        })),
        truncated: false
    }));
    answer('extension.fileRead', ({ path }) => {
        const { bytes, version } = files.read(inFolder(path));

        return { text: new TextDecoder().decode(bytes), version };
    });
    answer('extension.fileWrite', ({ path, text, version }) => ({
        version: files.write(inFolder(path), new TextEncoder().encode(text), { replace: true, version })
    }));
    answer('extension.fileFind', ({ folder = '.', globs, extensions, limit }) =>
        files.find(inFolder(folder), {
            ...(globs === undefined ? {} : { globs }),
            ...(extensions === undefined ? {} : { extensions }),
            ...(limit === undefined ? {} : { limit })
        })
    );

    // Bytes on their way to a file, by their upload, which only the commit puts there.
    const uploads = new Map<string, { path: string; bytes: Uint8Array; options: { replace?: boolean | undefined; version?: string | undefined } }>();

    answer('fs.writeBytesStart', ({ path, size, replace, expectedVersion }) => {
        const uploadId = `upload-${uploads.size + 1}`;

        uploads.set(uploadId, { path: inFolder(path), bytes: new Uint8Array(size), options: { replace, version: expectedVersion } });

        return { uploadId };
    });
    answer('fs.writePiece', ({ uploadId, offset, data }) => {
        uploads.get(uploadId)?.bytes.set(Uint8Array.fromBase64(data), offset);

        return {};
    });
    answer('fs.writeCommit', ({ uploadId }) => {
        const { path, bytes, options } = uploads.get(uploadId)!;

        return { size: bytes.byteLength, mtime: 0, version: files.write(path, bytes, options) };
    });
    // A node on the canvas the client names, a view of its own where it names none. It reaches the window as a change of the project does.
    const putSession = (kind: 'chat' | 'terminal', viewId: string | undefined, title: string): string => {
        const nodeId = `${kind}-${crypto.randomUUID()}`;

        nodes.push({ id: nodeId, kind, title, text: '', ...(viewId === undefined ? {} : { view: viewId }) });

        if (viewId === undefined) {
            putView({ id: nodeId, kind, name: title, node: { id: nodeId, kind, title } } as unknown as ProjectView);

            return nodeId;
        }

        const node = { id: nodeId, kind, title, x: 0, y: 800, w: 480, h: 320 } as CanvasNode;

        if (viewId === focusedCanvas().getState().viewId) {
            focusedCanvas().setState((state) => ({ nodes: { ...state.nodes, [nodeId]: node }, order: [...state.order, nodeId] }));
        } else {
            useDocument.setState(({ views }) => ({
                views: views.map((view) => (view.id === viewId && view.kind === 'canvas' ? ({ ...view, nodes: [...view.nodes, node] } as ProjectView) : view))
            }));
        }

        return nodeId;
    };

    answer('extension.agentStart', ({ viewId, title }) => {
        const nodeId = putSession('chat', viewId, title ?? 'Chat');

        chats.set(nodeId, '');
        startedChats.add(nodeId);

        return { nodeId };
    });
    // The machine keeps who opened the terminal, which is all it goes by when one is typed into.
    answer('extension.terminalOpen', ({ viewId, title }) => {
        const nodeId = putSession('terminal', viewId, title ?? 'Terminal');

        opened.add(nodeId);

        return { nodeId };
    });
    // As the machine's runtime calls `server/`: only a method of its own, and a throw answers `failed` unless it says a code.
    answer('extension.call', async ({ method, args }) => {
        const run = seed.server !== undefined && Object.hasOwn(seed.server, method) ? seed.server[method] : undefined;

        if (run === undefined) {
            throw new TransportError('not-found', `No method ${method}`);
        }

        try {
            return { result: (await (run as (...values: unknown[]) => unknown)(...args)) ?? null };
        } catch (e) {
            throw new TransportError(e instanceof ExtensionError ? e.code : 'failed', e instanceof Error ? e.message : String(e));
        }
    });
    answer('extension.action', ({ action, input }) => {
        const run = seed.actions?.[action as ExtensionActionName];

        if (run === undefined) {
            throw new TransportError('unavailable', `This machine does not run ${action} for an extension`);
        }

        const parsed = parseExtensionActionInput(action as ExtensionActionName, input);

        if (!parsed.ok) {
            throw new TransportError('invalid-input', parsed.message);
        }

        // As a machine sends it, with a picture as base64.
        return { output: extensionActionOutputToWire(action, run(parsed.input)) };
    });
    // The database of `HOLDS`, in the shape the machine's own requests give it.
    answer('database.connections', () => ({
        rev: 1,
        connections: HOLDS.connections.map((connection) => ({ ...connection, config: { engine: 'sqlite', path: '/work/a/main.db' }, shared: false }))
    }));
    answer('extension.databaseQuery', () => HOLDS.rows);
    answer('extension.watch', () => ({}));
    answer('extension.unwatch', () => ({}));
    answer('extension.agentStream', async ({ runId }) => {
        asked.resolve();

        // A machine that was slow to start gives what it had even after it was told to stop.
        if (seed.streamStart === 'held') {
            await start.promise;
        }

        for (const text of seed.stream ?? []) {
            machine.emit('extension.agentChunk', { runId, text });
        }

        const end = seed.streamEnd;

        if (end === 'waits') {
            const { promise, resolve } = Promise.withResolvers<void>();

            stops.set(runId, resolve);
            await promise;
        } else if (end !== undefined) {
            throw new TransportError('failed', end.fails);
        }

        return {};
    });
    // A run that waits ends once it is stopped, as the machine's own run does.
    answer('extension.agentStop', ({ runId }) => {
        stops.get(runId)?.();

        return {};
    });
    // The window keeps the link it has, so a second world of one test would go on talking to the machine of the first.
    disconnect?.();
    disconnect = connectFakeMachine(machine);
    // What the window holds goes to the machine before a call that needs it there, and this one holds nothing unsaved.
    useWindow.getState().show({
        kind: 'workspace',
        workspace: {
            connection: {
                endpointId: currentEndpointId(),
                transport: machine,
                projects: { flush: async () => undefined, wholeSaveBlock: () => null, saveWhole: async () => ({ status: 'saved' }) },
                drawings: { flush: async () => undefined },
                diagrams: { flush: async () => undefined }
            } as unknown as Connection
        }
    });
    // A person says yes to what the extension asks, as a test host answers by default, and types or picks what the seed says.
    const { person } = seed;
    const pickOf = (choices: readonly string[]): string => String(typeof person?.pick === 'number' ? person.pick : choices.indexOf(person?.pick ?? ''));
    const stopDialogs = useHostDialog.subscribe(({ request }) =>
        request?.answer(
            seed.declines === true ? null : request.choices !== undefined ? pickOf(request.choices) : request.field !== undefined ? (person?.prompt ?? '') : ''
        )
    );
    const stopOverlays = useOverlays.subscribe(({ open }) => {
        for (const overlay of open.filter((each) => !each.closing)) {
            overlay.close(person?.overlay);
        }
    });

    stopAnswering?.();
    stopAnswering = () => {
        stopDialogs();
        stopOverlays();
    };
    registerExtension(extension);
    // The loader reads the words before the entry of an extension runs.
    await speak(extension);
    useProject.setState({ current: { ...useProject.getState().current, ...PROJECT } });
    // A canvas on screen, so a node on it is on a canvas of this window. The client's events follow the canvas in front
    // once the view in front changes, which an earlier test file may have left on this one.
    defaultCanvases.of(SEED.view.id);
    defaultCanvases.focus(SEED.view.id);
    useDocument.setState({
        views: [
            emptyCanvas(SEED.view.id, SEED.view.name),
            ...(seed.views ?? []).map((view) => (view.kind === 'canvas' ? emptyCanvas(view.id, view.name) : ({ ...view, url: '' } as ProjectView))),
            ...[...new Set(nodes.map(viewOf))]
                .filter((view) => view !== SEED.view.id)
                .map((view) => ({ ...emptyCanvas(view, view), nodes: (seed.nodes ?? []).filter((node) => viewOf(node) === view).map(canvasNodeOf) }))
        ],
        activeViewId: null
    });
    useDocument.setState({ activeViewId: SEED.view.id });
    document.documentElement.dataset.theme = 'dark';
    useUiTheme.setState({ resolved: 'dark' });
    const onCanvas = [
        { id: SEED.node.id, kind: 'note', title: SEED.node.title, x: 0, y: 0, w: 320, h: 200 } as CanvasNode,
        ...(seed.nodes ?? []).filter((node) => viewOf(node) === SEED.view.id).map(canvasNodeOf)
    ];

    focusedCanvas().setState({
        viewId: SEED.view.id,
        nodes: Object.fromEntries(onCanvas.map((node) => [node.id, node])),
        order: onCanvas.map((node) => node.id),
        edges: [],
        selection: [],
        hidden: new Set((seed.nodes ?? []).flatMap((node) => (node.kind !== 'extension' && node.hidden === true ? [node.id] : []))),
        // At 100%, so what is on screen is the viewport from where the camera looks.
        camera: { x: -(seed.visible?.x ?? 0), y: -(seed.visible?.y ?? 0), zoom: 1 },
        viewport: { w: seed.visible?.width ?? 1280, h: seed.visible?.height ?? 800 }
    });

    seedAgents(seed.nodes ?? []);

    const focused: string[] = [];
    const revealed: string[] = [];
    const outside: string[] = [];
    const openWindow = window.open;
    const stopReveals = onNodeActivated((id) => revealed.push(id));
    const stopSettings = useUi.subscribe(({ settings }, last) => {
        if (settings.open && !last.settings.open) {
            outside.push('settings');
        }
    });

    window.open = (url) => {
        outside.push(String(url));

        return null;
    };
    stopOpening?.();
    stopOpening = () => {
        stopReveals();
        stopSettings();
        window.open = openWindow;
        useUi.getState().setSettings({ open: false, section: 'general' });
    };

    stopFocus?.();
    stopFocus = provideViewFocus(SEED.view.id, () => focused.push(SEED.view.id));

    if (seed.providers !== undefined) {
        useProvidersStore.getState().setProviders(
            currentEndpointId(),
            seed.providers.map((provider) => fakeProvider(provider.id, provider.name))
        );
    }

    const saved: { path: string; bytes: Uint8Array }[] = [];
    const shell: Partial<DesktopBridge> = {};

    if (seed.dialogs !== undefined) {
        const { save, pick, folder } = seed.dialogs;
        const pieces: Uint8Array[] = [];

        if (folder !== undefined) {
            shell.pickFolder = async () => folder;
        }

        // The shell's save stream and open dialog, which take a file only once it is whole.
        shell.saveFileStream = {
            begin: async () => save,
            write: async (_id, bytes) => void pieces.push(bytes),
            end: async () => {
                saved.push({ path: save ?? '', bytes: new Uint8Array(pieces.flatMap((piece) => [...piece])) });

                return save ?? '';
            },
            abort: async () => void pieces.splice(0),
            reveal: async () => true
        };
        shell.openFile = async () => (pick === null ? null : { kind: 'file', name: pick.name, path: pick.path ?? '', bytes: pick.bytes });
    }

    const copies = installClipboard(seed.clipboard);
    if (seed.printer !== undefined) {
        const { printer } = seed;

        // The shell's hidden print window, handed the whole document the stage and the snapshot made.
        shell.renderDocument = async (request) => {
            expect(request.html).toStartWith('<!doctype html>');

            return 'fails' in printer ? { ok: false, ...printer.fails } : { ok: true, bytes: printer.pdf };
        };
        shell.renderFormats = ['pdf', 'png'];
        // The same window's print dialog, and what the person does there.
        shell.printDocument = async (request) => {
            expect(request.html).toStartWith('<!doctype html>');

            if ('fails' in printer) {
                return { ok: false, ...printer.fails };
            }

            return printer.dialog === 'cancel' ? { ok: false, code: 'refused', message: 'the print was canceled' } : { ok: true };
        };
    }

    // Ruimte draws an HTML document itself, so a world that makes one needs only the stage.
    if (seed.printer !== undefined || seed.htmlDocument !== undefined) {
        // The stage hangs in the workspace, out of view, and waits on a clock that turns with the event loop.
        mounts.push(mount());
        await mounts.at(-1)?.render(createElement(RenderStage));
        provideRender((request) => exportDocument({ ...request, clock: new TurnClock() }));
    }

    if (Object.keys(shell).length > 0) {
        installDesktop(shell);
    }

    // The dialog's row writes the field to the machine, which tells every window that reads it.
    const choose = async (key: string, value: boolean | number | string): Promise<void> => {
        await act(async () => {
            stored.set(key, value);
            machine.emit('extension.storageChanged', { id: ID, key, value });
        });
    };
    const client = clientApiFor(extension);
    // A scenario awaits a render whole, which the stage draws on React's own schedule, as on a page.
    const api = {
        ...client,
        host: {
            ...client.host,
            render: ((...args: Parameters<typeof client.host.render>) => outsideAct(() => client.host.render(...args))) as typeof client.host.render,
            print: ((...args: Parameters<typeof client.host.print>) => outsideAct(() => client.host.print(...args))) as typeof client.host.print
        }
    };
    const draw = async (element: ReactElement): Promise<ContractScreen> => {
        const mounted = mount();

        mounts.push(mounted);
        await mounted.render(element);

        return screenOf(mounted);
    };

    return {
        api: api as never,
        ui,
        createElement: createElement as (type: unknown, props?: object | null, ...children: unknown[]) => unknown,
        async render(component) {
            api.defineSidebarCard({ id: `card-${mounts.length}`, title: 'Card', component: async () => ({ default: component as ComponentType }) });

            const card = useContributions.getState().sidebarCards.find((each) => each.id === `${ID}/card-${mounts.length}`);

            return draw(createElement(card?.component as ComponentType));
        },
        renderNode(type, nodeId) {
            const node = useContributions.getState().extensionNodes.find((each) => each.id === `${ID}/${type}`);

            return draw(createElement(node?.component as ComponentType<{ nodeId: string }>, { nodeId }));
        },
        async reconnect() {
            await act(async () => {
                machine.drop();
                machine.reopen();
            });
        },
        // As `forgetExtension` does when a person turns the extension off.
        async letGo() {
            await act(async () => {
                for (const dispose of extension.disposers.splice(0)) {
                    dispose();
                }
            });
        },
        async fromOtherWindow(write) {
            const key = 'storage' in write ? `ruimte.extension.${ID}.${write.storage}` : `ruimte.extension.${ID}.setting.${write.setting}`;

            // Another window writes the key, and only the other windows hear `storage`.
            await act(async () => {
                localStorage.setItem(key, JSON.stringify(write.value));
                window.dispatchEvent(new StorageEvent('storage', { key }));
            });
        },
        async fromServer(write) {
            await act(async () => {
                if (write.value === undefined) {
                    stored.delete(write.storage);
                } else {
                    stored.set(write.storage, write.value);
                }

                machine.emit(
                    'extension.storageChanged',
                    write.value === undefined ? { id: ID, key: write.storage } : { id: ID, key: write.storage, value: write.value }
                );
            });
        },
        holdStorage() {
            const gate = Promise.withResolvers<void>();

            held = gate;

            return () =>
                act(async () => {
                    held = null;
                    gate.resolve();
                });
        },
        async fileChanged(path) {
            const full = `${SEED.project.folder}/${path}`;

            await act(async () => {
                machine.emit('fs.changed', { root: full.slice(0, full.lastIndexOf('/')), paths: [full], changedPaths: [full] });
            });
        },
        started: () => machine.requests('extension.agentStart').map(({ viewId }) => (viewId === undefined ? 'view' : 'canvas')),
        streamStopped: () => machine.requests('extension.agentStop').length > 0,
        streamAsked: () => asked.promise,
        letStreamStart: () => start.resolve(),
        nodes: () => Object.keys(focusedCanvas().getState().nodes),
        slot: (action, place, extra) => resolveSlot([entryOf(action)], place, contextOf(extra))[0]?.title ?? null,
        async run(action, place, extra) {
            const entry = entryOf(action);
            const context = contextOf(extra);
            const shown = resolveSlot([entry], place, context)[0];

            if (shown === undefined) {
                return { ok: false, error: { code: 'refused', message: `${entry.title} does not show in ${place} here` } };
            }

            const toasts = useToasts.getState().toasts.length;

            await runAction({ ...entry, title: shown.title }, context, place);

            const failed = useToasts
                .getState()
                .toasts.slice(toasts)
                .find((toast) => toast.kind === 'error');

            return failed === undefined ? { ok: true, value: undefined } : { ok: false, error: { code: 'failed', message: String(failed.description) } };
        },
        select: (ids) => act(() => focusedCanvas().getState().select(ids)),
        showChat: (id) => void showDrawnChat(ID, id),
        finishTurn: async (chatId) => {
            const key = endpointKey(currentEndpointId(), chatId);
            const set = (patch: { status: 'running' | 'idle'; activeTurnId: string | null }): void =>
                useChats.setState((state) => {
                    const row = state.statusByKey[key];

                    return row === undefined ? state : { statusByKey: { ...state.statusByKey, [key]: { ...row, info: { ...row.info, ...patch } } } };
                });

            // What the extension listens to is asked of the machine first.
            await act(async () => undefined);
            await act(async () => {
                set({ status: 'running', activeTurnId: 'turn-1' });
                set({ status: 'idle', activeTurnId: null });
                // The window hears it from the machine, as `server/` does.
                tellEvent('agent.status', { node: { id: chatId }, status: 'idle', activity: null });
            });
        },
        notes: () =>
            Object.values(focusedCanvas().getState().nodes)
                .filter((node) => node.kind === 'note' && node.id !== SEED.node.id)
                .map((node) => ({ title: node.title, text: node.body ?? '' })),
        links: () =>
            focusedCanvas()
                .getState()
                .edges.map((edge) => ({ from: edge.from, to: edge.to })),
        typed: () => [...typed],
        focused: () => [...focused],
        revealed: () => [...revealed],
        inFront: () => useDocument.getState().activeViewId,
        panel: () => {
            const { open: shown, kind } = useUi.getState().panel;
            const own = `extension:${ID}/`;

            return shown && kind.startsWith(own) ? kind.slice(own.length) : null;
        },
        opened: () => [...outside],
        // As the files panel draws it, from the pack at `base`.
        async fileIcon(path) {
            const drawn = mount();

            mounts.push(drawn);
            await drawn.render(createElement(FileIcon, { path }));

            return drawn.host.querySelector('img')?.getAttribute('src')?.slice(extension.base.length) ?? null;
        },
        saved: () => [...saved],
        toasts: () => toasts.map(({ id: _id, ...toast }) => toast),
        copied: async () =>
            Promise.all(
                copies.map(async (entry) => ({
                    ...(entry['text/plain'] === undefined ? {} : { text: await entry['text/plain'].text() }),
                    ...(entry['text/html'] === undefined ? {} : { html: await entry['text/html'].text() }),
                    ...(entry['image/png'] === undefined ? {} : { png: new Uint8Array(await entry['image/png'].arrayBuffer()) })
                }))
            ),
        settingsSections: () =>
            useContributions
                .getState()
                .settingsSections.filter((section) => section.id === ID)
                .map((section) => section.id),
        settingsTabs: () =>
            useContributions
                .getState()
                .extensionSchemas.filter((schema) => schema.id === ID)
                .flatMap((schema) =>
                    schema.tabs.map((tab) => ({ label: tab.label, fields: tab.groups.flatMap((group) => group.fields.map((each) => each.label)) }))
                ),
        projectSettings: () =>
            useContributions
                .getState()
                .projectSettings.filter((section) => section.extension === ID)
                .map((section) => section.title),
        languageOf: (path) => definedLanguageOf(useContributions.getState().languages, path)?.language ?? null,
        // The hook `CodeFile` runs for its editor, on an editor that only keeps what it was told to draw.
        async openEditor(path) {
            const element = document.createElement('div');
            const surface = { current: element };
            const editor = new FakeEditor(element, { text: seed.files?.[path] ?? '' } as never);
            const full = `${SEED.project.folder}/${path}`;
            const Open = (): null => {
                useEditorDecorations(editor, full);
                useEditorSelectionSource(editor, full, surface);

                return null;
            };
            const mounted = mount();
            const kindOf = (color: string): string => Object.entries(DECORATION_COLORS).find(([, token]) => token === color)?.[0] ?? color;

            element.tabIndex = -1;
            document.body.append(element);
            mounts.push(mounted);
            await mounted.render(createElement(Open));

            return {
                marks: () => editor.lineHighlights.map((mark) => ({ line: mark.startLine, endLine: mark.endLine, kind: kindOf(mark.color) })),
                async select(from, to) {
                    await act(async () => {
                        element.focus();
                        editor.setSelection({
                            start: { line: from.line - 1, character: from.column - 1 },
                            end: { line: to.line - 1, character: to.column - 1 }
                        });
                    });
                },
                async close() {
                    element.remove();
                    mounts.splice(mounts.indexOf(mounted), 1);
                    await mounted.unmount();
                }
            };
        },
        async setLanguage(language) {
            await act(async () => void (await i18next.changeLanguage(language)));
        },
        chooseProjectSetting: (key, value) => choose(projectSettingKey(SEED.project.id, key), value),
        chooseMachineSetting: (key, value) => choose(machineSettingKey(key), value),
        failures: () =>
            useToasts
                .getState()
                .toasts.slice(before)
                .filter((toast) => toast.kind === 'error')
                .map((toast) => ({ text: String(toast.title), detail: String(toast.description) })),
        defined: (kind) => DEFINED[kind](useContributions.getState()),
        async fromServerEvent(name, payload) {
            await act(async () => {
                machine.emit('extension.message', { id: ID, name, payload });
            });
        },
        sent: () => [...sent],
        notified: () =>
            useToasts
                .getState()
                .toasts.slice(before)
                .filter((toast) => toast.kind !== 'error')
                .map((toast) => String(toast.title)),
        removeView: async (id) => {
            await act(async () => useDocument.getState().deleteView(id));
        },
        goTo: async (project) => {
            await act(async () =>
                useProject.setState({ current: project === null ? null : { ...PROJECT, projectId: project.id, name: project.name, folder: project.folder } })
            );
        },
        async fromMachine(name, payload) {
            if (name === 'terminal.exited') {
                stopped.add((payload as { terminal: { id: string } }).terminal.id);
            }

            await act(async () => tellEvent(name, payload));
        },
        openedArtifacts: () => useFiles.getState().tabs.flatMap((tab) => ('artifactId' in tab && tab.artifactId !== undefined ? [tab.artifactId] : [])),
        openedAt: () => {
            const { revealLine } = useFiles.getState();

            return revealLine === null ? null : { path: revealLine.key, line: revealLine.line, column: revealLine.column };
        }
    };
};

clientContract(openWorld);
projectContract(clientProjectWorld(openWorld));

type Contributions = ReturnType<typeof useContributions.getState>;

/* The ids of the extension's own, under a prefix of the list they are in. */
function ownIds(entries: readonly { id: string }[], prefix = `${ID}/`): string[] {
    return entries.flatMap((entry) => (entry.id.startsWith(prefix) ? [entry.id.slice(prefix.length)] : []));
}

/* Where the client host keeps what each define function registered, by the id the extension gave it. */
const DEFINED: Record<DefinedKind, (state: Contributions) => string[]> = {
    definePanel: (state) =>
        ownIds(
            state.panels.map((panel) => ({ id: panel.kind })),
            `extension:${ID}/`
        ),
    defineSidebarCard: (state) => ownIds(state.sidebarCards),
    defineFileViewer: (state) => ownIds(state.fileViewers),
    defineDiffViewer: (state) => ownIds(state.diffViewers),
    defineMarkdownBlock: (state) => ownIds(state.markdownBlocks),
    defineToolResult: (state) => ownIds(state.toolResults),
    definePaletteSource: (state) => ownIds(state.paletteSources),
    // A view of its own adds a command to open it, under `view/`, which is no command the extension defined.
    defineCommand: (state) => ownIds(state.commands, `extension:${ID}/`).filter((id) => !id.startsWith('view/')),
    defineTemplate: (state) => ownIds(state.slotEntries, `${ID}/template/`),
    defineVoiceAction: (state) => ownIds(state.voiceActions),
    defineMenu: (state) => ownIds(state.slotEntries.filter((entry) => entry.kind === 'menu')),
    defineWidget: (state) => ownIds(state.slotEntries.filter((entry) => entry.kind === 'widget'))
};

const PROJECT = {
    projectId: SEED.project.id,
    name: SEED.project.name,
    color: '#000',
    folder: SEED.project.folder,
    lastOpenedAt: 0,
    closedAt: null,
    available: true,
    icon: { kind: 'initial' as const, value: 'A' },
    nameSource: 'chosen' as const
};
