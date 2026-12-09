import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import type {
    ChatInfo,
    ChatItem,
    EventMap,
    EventType,
    ProjectCanvasView,
    ProjectDocument,
    ProjectLocal,
    ProjectNode,
    ProjectSummary,
    ProviderInfo,
    RequestMap,
    RequestType
} from '@ruimte/contracts';
import type { ComponentType } from 'react';
import { BUILT_IN_API, BUILT_IN_FOLDERS, builtInModule } from '../built-ins';
import { reactCompilerPlugin } from '../testing/react-compiler-transform';

interface FiberNode {
    tag: number;
    flags: number;
    type: unknown;
    memoizedProps: Record<string, unknown> | null;
    child: FiberNode | null;
    sibling: FiberNode | null;
    alternate: FiberNode | null;
}

interface FiberRoot {
    current: FiberNode;
}

interface CommitCounts {
    profilerCommits: number;
    Canvas: number;
    NodeFrame: number;
    NodeFrameContent: number;
    EdgeLayer: number;
    EdgeRow: number;
    Minimap: number;
    NeedsYouDots: number;
    TextElementView: number;
    DerivedCards: number;
    ChatBeside: number;
    ChatBody: number;
    nodeFrameById: Record<string, number>;
    nodeFrameContentById: Record<string, number>;
    chatBodyById: Record<string, number>;
}

const PERFORMED_WORK_FLAG = 1;
const TRACKED_COMPONENTS = new Set([
    'Canvas',
    'NodeFrame',
    'NodeFrameContent',
    'EdgeLayer',
    'EdgeRow',
    'Minimap',
    'NeedsYouDots',
    'TextElementView',
    'DerivedCards',
    'ChatBeside',
    'ChatBody'
]);

let trackingCommits = false;
let currentFibers = new WeakSet<object>();
let activeCounts = emptyCommitCounts();

function emptyCommitCounts(): CommitCounts {
    return {
        profilerCommits: 0,
        Canvas: 0,
        NodeFrame: 0,
        NodeFrameContent: 0,
        EdgeLayer: 0,
        EdgeRow: 0,
        Minimap: 0,
        NeedsYouDots: 0,
        TextElementView: 0,
        DerivedCards: 0,
        ChatBeside: 0,
        ChatBody: 0,
        nodeFrameById: {},
        nodeFrameContentById: {},
        chatBodyById: {}
    };
}

function componentNameOf(fiber: FiberNode): string | null {
    const type = fiber.type;

    if (typeof type === 'function') {
        const fn = type as { displayName?: string; name?: string };

        return fn.displayName || fn.name || null;
    }

    if (typeof type === 'object' && type !== null && 'type' in type) {
        const inner = (type as { type?: unknown }).type;

        if (typeof inner === 'function') {
            const fn = inner as { displayName?: string; name?: string };

            return fn.displayName || fn.name || null;
        }
    }

    return null;
}

function incrementId(map: Record<string, number>, props: Record<string, unknown> | null): void {
    const id = props?.id;

    if (typeof id !== 'string') {
        return;
    }

    map[id] = (map[id] ?? 0) + 1;
}

function recordRenderedFiber(fiber: FiberNode): void {
    const name = componentNameOf(fiber);

    if (name === null || !TRACKED_COMPONENTS.has(name)) {
        return;
    }

    switch (name) {
        case 'Canvas':
            activeCounts.Canvas += 1;
            break;
        case 'NodeFrame':
            activeCounts.NodeFrame += 1;
            incrementId(activeCounts.nodeFrameById, fiber.memoizedProps);
            break;
        case 'NodeFrameContent':
            activeCounts.NodeFrameContent += 1;
            incrementId(activeCounts.nodeFrameContentById, fiber.memoizedProps);
            break;
        case 'EdgeLayer':
            activeCounts.EdgeLayer += 1;
            break;
        case 'EdgeRow':
            activeCounts.EdgeRow += 1;
            break;
        case 'Minimap':
            activeCounts.Minimap += 1;
            break;
        case 'NeedsYouDots':
            activeCounts.NeedsYouDots += 1;
            break;
        case 'TextElementView':
            activeCounts.TextElementView += 1;
            break;
        case 'DerivedCards':
            activeCounts.DerivedCards += 1;
            break;
        case 'ChatBeside':
            activeCounts.ChatBeside += 1;
            break;
        case 'ChatBody':
            activeCounts.ChatBody += 1;
            incrementId(activeCounts.chatBodyById, fiber.memoizedProps);
            break;
    }
}

/*
 * Walks only fibers newly committed in this commit by maintaining the set of currently committed
 * fiber objects and skipping any fiber already present (whose subtree React bailed out on).
 */
function walkCommittedFibers(root: FiberNode): void {
    const stack: FiberNode[] = [root];

    while (stack.length > 0) {
        const fiber = stack.pop()!;

        if (currentFibers.has(fiber)) {
            continue;
        }

        currentFibers.add(fiber);

        if (fiber.alternate !== null) {
            currentFibers.delete(fiber.alternate);
        }

        if ((fiber.flags & PERFORMED_WORK_FLAG) !== 0) {
            recordRenderedFiber(fiber);
        }

        for (let child = fiber.child; child !== null; child = child.sibling) {
            stack.push(child);
        }
    }
}

function installDevToolsHook(): void {
    const renderers = new Map<number, unknown>();
    let nextRendererId = 1;

    (globalThis as Record<string, unknown>).__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
        supportsFiber: true,
        isDisabled: false,
        renderers,
        inject(renderer: unknown): number {
            const id = nextRendererId++;
            renderers.set(id, renderer);

            return id;
        },
        onCommitFiberRoot(_id: number, root: FiberRoot): void {
            if (!trackingCommits) {
                return;
            }

            walkCommittedFibers(root.current);
        },
        onCommitFiberUnmount(): void {},
        onPostCommitFiberRoot(): void {}
    };
}

function registerBootstrapPlugins(): void {
    const silentWorker = 'export default class { postMessage() {} addEventListener() {} removeEventListener() {} terminate() {} }';

    Bun.plugin({
        name: 'vite-worker',
        setup(build) {
            build.onResolve({ filter: /\?worker$/ }, (args) => ({ path: args.path, namespace: 'vite-worker' }));
            build.onLoad({ filter: /.*/, namespace: 'vite-worker' }, () => ({ contents: silentWorker, loader: 'js' }));
        }
    });

    Bun.plugin(reactCompilerPlugin);

    const separator = '[\\\\/]';
    const escaped = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
    const pattern = (path: string): string => path.replaceAll('\\', '/').split('/').map(escaped).join(separator);
    const extensions = pattern(fileURLToPath(new URL('../../../extensions/', import.meta.url)));
    const builtInFiles = new RegExp(`^(?:${pattern(BUILT_IN_API)}|${extensions}(?:${BUILT_IN_FOLDERS.map(escaped).join('|')})${separator}.*\\.tsx?)(?:$|\\?)`);

    Bun.plugin({
        name: 'ruimte-built-ins',
        setup(build) {
            build.onLoad({ filter: builtInFiles }, async (args) => {
                const [path = args.path] = args.path.split('?');
                const code = await Bun.file(path).text();

                return { contents: builtInModule(args.path, code) ?? code, loader: path.endsWith('.tsx') ? 'tsx' : 'ts' };
            });
        }
    });
}

function patchHappyDomLayout(): void {
    const dimensions = ['offsetWidth', 'offsetHeight', 'clientWidth', 'clientHeight', 'scrollHeight'] as const;

    const measure = (element: HTMLElement, name: (typeof dimensions)[number]): number => {
        if (element.hasAttribute('data-canvas-surface')) {
            return name.endsWith('Width') ? 1280 : 800;
        }

        if (!element.closest('[data-node-id]')) {
            return 0;
        }

        if (name === 'scrollHeight') {
            return element.classList.contains('chat-scroll') ? 1000 : 80;
        }

        if (name.endsWith('Width')) {
            return 420;
        }

        return element.hasAttribute('data-file-cwd') || element.classList.contains('chat-scroll') ? 260 : 40;
    };

    for (const name of dimensions) {
        Object.defineProperty(HTMLElement.prototype, name, {
            get(this: HTMLElement) {
                return measure(this, name);
            },
            configurable: true
        });
    }
}

// Install hook, DOM globals, and Bun plugins before loading React or any client module.
installDevToolsHook();
GlobalRegistrator.register({ url: 'http://localhost/', width: 1280, height: 800 });

if (typeof Response !== 'undefined' && typeof Response.prototype.bytes !== 'function') {
    Response.prototype.bytes = async function bytes(this: Response): Promise<Uint8Array<ArrayBuffer>> {
        return new Uint8Array(await this.arrayBuffer());
    };
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
patchHappyDomLayout();
registerBootstrapPlugins();
await import('../node_modules/@adecore/ui/src/testing/dedupe.ts');

const [
    { ChatHostProvider },
    { AGENTS_LOCALES },
    { useChats },
    { CHARTS_NAMESPACE, CHARTS_RESOURCES },
    { default: editorWords },
    { UI_NAMESPACE, UI_RESOURCES, UIProvider },
    { EVENT_SCHEMAS, REQUEST_SCHEMAS },
    { default: i18next },
    { Profiler, act, createElement },
    { createRoot },
    { Canvas },
    { farNodeKey },
    { WORKSPACE_CHAT_HOST },
    { dropClientLocal },
    { forgetCachedList },
    { connectPlatform },
    { connectFormat },
    { defaultCanvases, canvasOfNode },
    { useDocument },
    { LOCAL_ENDPOINT_ID, endpointById, useEndpoints },
    { FALLBACK_LANGUAGE },
    { visibleNodeIds },
    { useProjectList },
    { useSettings },
    { useToasts },
    { useUi },
    { CellViewContext },
    { lineRoutes },
    { pool },
    { TransportError },
    { configureClient },
    { installClientHooks },
    { installWorkspace },
    { ConnectionProvider },
    { dropMachine, enterWorkspace, showStart },
    { windowWorkspace }
] = await Promise.all([
    import('@adecore/agents-react'),
    import('@adecore/agents-react/locales'),
    import('@adecore/agents-react/state'),
    import('@adecore/charts'),
    import('@adecore/editor-react/locales/en'),
    import('@adecore/ui'),
    import('@ruimte/contracts'),
    import('i18next'),
    import('react'),
    import('react-dom/client'),
    import('@/canvas/Canvas'),
    import('@/canvas/culling'),
    import('@/chat/workspace-host'),
    import('@/clients/project/client-local'),
    import('@/clients/project/list'),
    import('@/desktop/bridge'),
    import('@/format/source'),
    import('@/state/canvas'),
    import('@/state/document'),
    import('@/state/endpoints'),
    import('@/state/languages'),
    import('@/state/node-in-view'),
    import('@/state/project-list'),
    import('@/state/settings'),
    import('@/state/toasts'),
    import('@/state/ui'),
    import('@/state/workspace-stores'),
    import('@/surface/canvas/line-routes'),
    import('@/transport'),
    import('@/transport-api/transport'),
    import('@/wiring/client-config'),
    import('@/wiring/client-hooks'),
    import('@/wiring/workspace'),
    import('@/workspace/ConnectionProvider'),
    import('@/workspace/connections'),
    import('@/workspace/window')
]);

type CanvasStore = NonNullable<ReturnType<typeof canvasOfNode>>;
type PooledTransport = import('@/transport/pool').PooledTransport;
type ConnectionState = import('@/transport-api/transport').ConnectionState;
type TransportStatus = import('@/transport-api/transport').TransportStatus;
type Endpoint = import('@/state/endpoints').Endpoint;
type Edge = import('@/state/canvas').Edge;
type CanvasNode = import('@/state/canvas').CanvasNode;
type TextElement = import('@/state/canvas').TextElement;

interface SchemaDef {
    type: string;
    shape?: Record<string, { _zod: { def: SchemaDef; optin?: string } }>;
    innerType?: { _zod: { def: SchemaDef } };
    options?: Array<{ _zod: { def: SchemaDef } }>;
    in?: { _zod: { def: SchemaDef } };
    values?: unknown[];
    entries?: Record<string, unknown>;
}

function emptyOf(def: SchemaDef): unknown {
    switch (def.type) {
        case 'object':
            return Object.fromEntries(
                Object.entries(def.shape ?? {})
                    .filter(([, field]) => field._zod.optin !== 'optional')
                    .map(([name, field]) => [name, emptyOf(field._zod.def)])
            );
        case 'array':
            return [];
        case 'record':
            return {};
        case 'string':
            return '';
        case 'number':
        case 'int':
            return 0;
        case 'boolean':
            return false;
        case 'null':
        case 'nullable':
            return null;
        case 'literal':
            return def.values?.[0];
        case 'enum':
            return Object.values(def.entries ?? {})[0];
        case 'union':
            return emptyOf(def.options![0]!._zod.def);
        case 'pipe':
            return emptyOf(def.in!._zod.def);
        case 'default':
        case 'readonly':
        case 'catch':
        case 'nonoptional':
            return emptyOf(def.innerType!._zod.def);
        default:
            return undefined;
    }
}

type Answer<T extends RequestType> = (payload: RequestMap[T]['payload']) => RequestMap[T]['result'] | Promise<RequestMap[T]['result']>;

class BenchmarkMachine implements PooledTransport {
    connection: ConnectionState = { status: 'open', attempts: 0, retryAt: null, features: Object.keys(REQUEST_SCHEMAS) };
    private readonly answers = new Map<RequestType, Answer<RequestType>>();
    private readonly handlers = new Map<EventType, Set<(payload: never) => void>>();
    private readonly statusHandlers = new Set<(status: TransportStatus) => void>();

    get status(): TransportStatus {
        return this.connection.status;
    }

    answer<T extends RequestType>(type: T, answer: Answer<T>): void {
        this.answers.set(type, answer as unknown as Answer<RequestType>);
    }

    emit<E extends EventType>(event: E, payload: EventMap[E]): void {
        EVENT_SCHEMAS[event].parse(payload);

        for (const handler of this.handlers.get(event) ?? []) {
            (handler as (payload: EventMap[E]) => void)(payload);
        }
    }

    async request<T extends RequestType>(type: T, payload: RequestMap[T]['payload']): Promise<RequestMap[T]['result']> {
        if (this.status !== 'open') {
            throw new TransportError('not-connected', 'The benchmark machine is down');
        }

        const answer = this.answers.get(type) ?? (type === 'provider.detect' ? this.answers.get('provider.list') : undefined);

        if (answer !== undefined) {
            return (await answer(payload)) as RequestMap[T]['result'];
        }

        const schema = (REQUEST_SCHEMAS as unknown as Record<string, { result: { _zod: { def: SchemaDef } } }>)[type];

        return emptyOf(schema!.result._zod.def) as RequestMap[T]['result'];
    }

    on<E extends EventType>(event: E, handler: (payload: EventMap[E]) => void): () => void {
        let handlers = this.handlers.get(event);

        if (handlers === undefined) {
            handlers = new Set();
            this.handlers.set(event, handlers);
        }

        handlers.add(handler as (payload: never) => void);

        return () => {
            handlers.delete(handler as (payload: never) => void);
        };
    }

    subscribeStatus(handler: (status: TransportStatus) => void): () => void {
        this.statusHandlers.add(handler);

        return () => {
            this.statusHandlers.delete(handler);
        };
    }

    switchTo(): void {}

    retarget(): void {}

    reconnect(): void {}

    dispose(): void {}
}

const BENCH_ENDPOINT: Endpoint = {
    id: 'bench-machine',
    label: 'Benchmark machine',
    httpBaseUrl: 'http://127.0.0.1:1',
    wsBaseUrl: 'ws://127.0.0.1:1',
    reachability: 'lan',
    daemonId: null,
    daemonPublicKey: null
};

const BENCH_PROJECT: ProjectSummary = {
    projectId: 'project-bench',
    name: 'Bench',
    color: '#000',
    folder: '/work/bench',
    lastOpenedAt: 0,
    closedAt: null,
    available: true,
    icon: { kind: 'initial', value: 'B' },
    nameSource: 'chosen'
};

const BENCH_PROVIDER: ProviderInfo = {
    kind: 'claude',
    name: 'Claude Code',
    installed: true,
    version: '2.1.0',
    models: [{ slug: 'model', name: 'Model', legacy: false, isDefault: true, options: [] }],
    defaultModel: 'model',
    capabilities: { chat: true, terminal: true, fork: true },
    resumeCommand: 'claude --resume {id}'
} as unknown as ProviderInfo;

function chatInfoOf(chatId: string, patch: Partial<ChatInfo> = {}): ChatInfo {
    return {
        chatId,
        provider: 'claude',
        cwd: BENCH_PROJECT.folder,
        agentSessionId: null,
        model: null,
        selection: { model: 'model', options: {} },
        runtimeMode: 'supervised',
        status: 'idle',
        running: false,
        activeTurnId: null,
        slashCommands: [],
        usage: { turns: 1, contextTokens: 4_200, contextWindow: 200_000, costUsd: 0.02 },
        background: [],
        createdAt: 1,
        ...patch
    };
}

function initialChatItems(chatId: string): ChatItem[] {
    return [
        { id: `${chatId}-u1`, kind: 'user', createdAt: 1, turnId: 'turn-1', text: 'Summarize the rendering pipeline for this module.' },
        {
            id: `${chatId}-a1`,
            kind: 'assistant',
            createdAt: 2,
            turnId: 'turn-1',
            text: 'The pipeline separates camera transforms from layout reads and batches edge routing per geometry change.',
            streaming: false
        }
    ];
}

function fixtureFileText(path: string): string {
    const lines = [`// ${path}`, 'export interface RenderMetric {', '    readonly name: string;', '    readonly durationMs: number;', '}', ''];

    for (let i = 0; i < 24; i++) {
        lines.push(`export function step${String(i).padStart(2, '0')}(value: number): number { return value * ${(i % 7) + 1} + ${i}; }`);
    }

    return lines.join('\n');
}

function noteMarkdown(index: number): string {
    return [
        `## Architecture Note ${index}`,
        '',
        '- Keep canvas pan transforms off React state.',
        '- Cache orthogonal edge routes by obstacle geometry.',
        `- Track sibling renders for cluster ${(index % 6) + 1}.`
    ].join('\n');
}

const VIEW_ID = 'bench-canvas';
const VIEWPORT = { w: 1280, h: 800 };
const INITIAL_CAMERA = { x: 0, y: 0, zoom: 0.65 };
const DRAG_TARGET_ID = 'chat-01';
const STREAM_CHAT_ID = 'chat-01';
const STREAM_ITEM_ID = 'stream-answer';

interface HeavyFixture {
    view: ProjectCanvasView;
    nodeIds: string[];
    nonGroupIds: string[];
    dragTargetId: string;
    dragEdgeCount: number;
    counts: {
        totalNodes: number;
        chat: number;
        terminal: number;
        file: number;
        note: number;
        group: number;
        edges: number;
        texts: number;
    };
}

function buildHeavyFixture(): HeavyFixture {
    const columns = 6;
    const nodeW = 420;
    const nodeH = 300;
    const gap = 60;
    const stepX = nodeW + gap;
    const stepY = nodeH + gap;

    const kindSchedule: Array<'chat' | 'terminal' | 'file' | 'note'> = [];
    const remaining = { chat: 16, terminal: 12, file: 12, note: 14 };

    while (remaining.chat + remaining.terminal + remaining.file + remaining.note > 0) {
        for (const kind of ['chat', 'terminal', 'file', 'note'] as const) {
            if (remaining[kind] > 0) {
                kindSchedule.push(kind);
                remaining[kind] -= 1;
            }
        }
    }

    const seen = { chat: 0, terminal: 0, file: 0, note: 0 };
    const nonGroupNodes: ProjectNode[] = [];

    for (let index = 0; index < kindSchedule.length; index++) {
        const kind = kindSchedule[index]!;
        seen[kind] += 1;
        const nth = String(seen[kind]).padStart(2, '0');
        const col = index % columns;
        const row = Math.floor(index / columns);
        const x = col * stepX;
        const y = row * stepY;

        if (kind === 'chat') {
            nonGroupNodes.push({ id: `chat-${nth}`, kind: 'chat', title: `Chat ${nth}`, provider: 'claude', x, y, w: nodeW, h: nodeH });
        } else if (kind === 'terminal') {
            nonGroupNodes.push({ id: `term-${nth}`, kind: 'terminal', title: `Terminal ${nth}`, x, y, w: nodeW, h: nodeH });
        } else if (kind === 'file') {
            nonGroupNodes.push({ id: `file-${nth}`, kind: 'file', title: `module-${nth}.ts`, path: `src/module-${nth}.ts`, x, y, w: nodeW, h: nodeH });
        } else {
            nonGroupNodes.push({ id: `note-${nth}`, kind: 'note', title: `Note ${nth}`, body: noteMarkdown(seen.note), x, y, w: nodeW, h: nodeH });
        }
    }

    const groupNodes: ProjectNode[] = [];

    for (let gRow = 0; gRow < 3; gRow++) {
        for (let gCol = 0; gCol < 2; gCol++) {
            const groupIndex = gRow * 2 + gCol + 1;
            const startCol = gCol * 3;
            const startRow = gRow * 3;
            const memberIds: string[] = [];

            for (let r = startRow; r < startRow + 3; r++) {
                for (let c = startCol; c < startCol + 3; c++) {
                    const member = nonGroupNodes[r * columns + c];

                    if (member !== undefined) {
                        memberIds.push(member.id);
                    }
                }
            }

            groupNodes.push({
                id: `group-${String(groupIndex).padStart(2, '0')}`,
                kind: 'group',
                title: `Cluster ${groupIndex}`,
                x: startCol * stepX - 24,
                y: startRow * stepY - 56,
                w: 3 * nodeW + 2 * gap + 48,
                h: 3 * nodeH + 2 * gap + 80,
                memberIds
            });
        }
    }

    const nodes: ProjectNode[] = [...groupNodes, ...nonGroupNodes];
    const nonGroupIds = nonGroupNodes.map((node) => node.id);

    const edges: ProjectCanvasView['edges'] = [];
    const usedPairs = new Set<string>();

    const addEdge = (from: string, to: string, extra: Partial<ProjectCanvasView['edges'][number]> = {}): void => {
        const key = `${from}->${to}`;

        if (from === to || usedPairs.has(key)) {
            return;
        }

        usedPairs.add(key);
        edges.push({ id: `edge-${String(edges.length + 1).padStart(2, '0')}`, from, to, ...extra });
    };

    // 6 edges directly connected to DRAG_TARGET_ID (`chat-01`), crossing intermediate nodes to exercise routing.
    const dragTargets = [nonGroupIds[1]!, nonGroupIds[2]!, nonGroupIds[6]!, nonGroupIds[8]!, nonGroupIds[13]!, nonGroupIds[15]!];

    for (let i = 0; i < dragTargets.length; i++) {
        if (i % 2 === 0) {
            addEdge(DRAG_TARGET_ID, dragTargets[i]!, i === 0 ? { label: 'context', fromSide: 'right' } : {});
        } else {
            addEdge(dragTargets[i]!, DRAG_TARGET_ID, i === 1 ? { label: 'output', toSide: 'bottom' } : {});
        }
    }

    // 39 additional edges across the 54 non-group nodes (mix of adjacent, multi-hop, and diagonal).
    const offsets = [1, 2, 6, 7, 13];

    for (let i = 1; i < nonGroupIds.length && edges.length < 45; i++) {
        const offset = offsets[i % offsets.length]!;
        const targetIndex = (i + offset) % nonGroupIds.length;
        const from = nonGroupIds[i]!;
        const to = nonGroupIds[targetIndex]!;

        if (from === DRAG_TARGET_ID || to === DRAG_TARGET_ID) {
            continue;
        }

        addEdge(from, to, edges.length % 9 === 0 ? { label: `link ${edges.length + 1}` } : {});
    }

    const texts: ProjectCanvasView['texts'] = Array.from({ length: 12 }, (_, index) => ({
        id: `text-${String(index + 1).padStart(2, '0')}`,
        text: `Region ${index + 1} annotation`,
        x: (index % 4) * (stepX * 1.5) + 12,
        y: Math.floor(index / 4) * (stepY * 3) - 96,
        size: index % 3 === 0 ? 20 : 14,
        bold: index % 3 === 0
    }));

    return {
        view: { kind: 'canvas', id: VIEW_ID, name: 'Benchmark', nodes, texts, edges, layouts: [] },
        nodeIds: nodes.map((node) => node.id),
        nonGroupIds,
        dragTargetId: DRAG_TARGET_ID,
        dragEdgeCount: edges.filter((edge) => edge.from === DRAG_TARGET_ID || edge.to === DRAG_TARGET_ID).length,
        counts: {
            totalNodes: nodes.length,
            chat: 16,
            terminal: 12,
            file: 12,
            note: 14,
            group: 6,
            edges: edges.length,
            texts: texts.length
        }
    };
}

async function initClientRuntime(): Promise<void> {
    const folder = fileURLToPath(new URL(`../src/i18n/locales/${FALLBACK_LANGUAGE}/`, import.meta.url));
    const resources = Object.fromEntries(
        readdirSync(folder)
            .filter((name) => name.endsWith('.json'))
            .map((name) => [name.slice(0, -'.json'.length), JSON.parse(readFileSync(join(folder, name), 'utf8')) as Record<string, unknown>])
    );
    const agentsWords = await AGENTS_LOCALES[FALLBACK_LANGUAGE]!();

    await i18next.init({
        lng: FALLBACK_LANGUAGE,
        fallbackLng: FALLBACK_LANGUAGE,
        defaultNS: 'common',
        interpolation: { escapeValue: false },
        resources: {
            [FALLBACK_LANGUAGE]: {
                ...resources,
                ...agentsWords,
                [UI_NAMESPACE]: UI_RESOURCES.en,
                [CHARTS_NAMESPACE]: CHARTS_RESOURCES.en,
                editor: editorWords
            }
        }
    });

    await import('@/extensions/built-in');

    installClientHooks();
    configureClient();
    installWorkspace();
    connectFormat();
    connectPlatform();
}

function connectBenchmarkMachine(machine: BenchmarkMachine): () => void {
    useEndpoints.getState().add(BENCH_ENDPOINT);
    const endpoint = endpointById(BENCH_ENDPOINT.id);

    if (endpoint === null) {
        throw new Error('Failed to register benchmark endpoint');
    }

    const poolInternal = pool as unknown as { open: (row: Endpoint) => PooledTransport };
    const originalOpen = poolInternal.open;
    poolInternal.open = () => machine;
    const release = pool.hold(endpoint);

    return () => {
        release();
        pool.drop(BENCH_ENDPOINT.id);
        poolInternal.open = originalOpen;
        useEndpoints.getState().setActive(LOCAL_ENDPOINT_ID);
        useEndpoints.getState().remove(BENCH_ENDPOINT.id);
    };
}

interface MountedCanvas {
    host: HTMLElement;
    store: CanvasStore;
    machine: BenchmarkMachine;
    mountActualDurationMs: number;
    mountWallMs: number;
    mountCommits: CommitCounts;
    resetProfiler(): void;
    readProfiler(): { commits: number; actualDurationMs: number };
    close(): Promise<void>;
}

async function flushMicrotasks(): Promise<void> {
    for (let i = 0; i < 3; i++) {
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
    }
}

async function mountHeavyCanvas(fixture: HeavyFixture, trackMount: boolean): Promise<MountedCanvas> {
    const machine = new BenchmarkMachine();
    machine.answer('project.open', () => ({
        summary: BENCH_PROJECT,
        document: { version: 3, rev: 1, name: BENCH_PROJECT.name, color: BENCH_PROJECT.color, views: [fixture.view] } as ProjectDocument,
        local: { activeViewId: VIEW_ID, views: {} } as ProjectLocal
    }));
    machine.answer('project.list', () => ({ projects: [BENCH_PROJECT] }));
    machine.answer('project.save', ({ baseRev }) => ({ rev: baseRev + 1 }) as never);
    machine.answer('provider.list', () => ({ providers: [BENCH_PROVIDER] }));
    machine.answer('chat.attach', ({ chatId }) => {
        const items = initialChatItems(chatId);

        if (chatId === STREAM_CHAT_ID) {
            items.push({ id: STREAM_ITEM_ID, kind: 'assistant', createdAt: 3, turnId: 'turn-2', text: 'Starting analysis...\n', streaming: true });
        }

        return {
            info: chatInfoOf(chatId, chatId === STREAM_CHAT_ID ? { status: 'running', running: true, activeTurnId: 'turn-2' } : {}),
            items,
            seq: 1
        } as never;
    });
    machine.answer('session.attach', () => ({ screen: '$ bun test\n42 passed\n$ ', cols: 80, rows: 24, exited: false }));
    machine.answer('fs.read', ({ path }) => {
        const text = fixtureFileText(path);

        return { kind: 'text' as const, text, encoding: 'utf-8' as const, size: text.length, mtime: 1, language: 'typescript' };
    });

    const disconnect = connectBenchmarkMachine(machine);
    dropClientLocal(localStorage, BENCH_ENDPOINT.id, BENCH_PROJECT.projectId);
    useSettings.getState().update({ canvasMinimap: true, canvasRenderDistance: 'standard' });

    await enterWorkspace(BENCH_ENDPOINT.id, { projectId: BENCH_PROJECT.projectId });
    const workspace = windowWorkspace();

    if (workspace === null) {
        disconnect();
        throw new Error('Failed to enter benchmark workspace');
    }

    const store = canvasOfNode(fixture.dragTargetId);

    if (store === null) {
        showStart();
        dropMachine(BENCH_ENDPOINT.id);
        disconnect();
        throw new Error('Canvas store not created for benchmark view');
    }

    store.getState().setViewport(VIEWPORT);
    store.getState().setCamera(INITIAL_CAMERA);
    store.getState().setBodyFocus(null);
    store.getState().clearSelection();

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    let profilerCommits = 0;
    let profilerActualDurationMs = 0;

    const onProfilerRender = (_id: string, _phase: 'mount' | 'update' | 'nested-update', actualDuration: number): void => {
        profilerCommits += 1;
        profilerActualDurationMs += actualDuration;

        if (trackingCommits) {
            activeCounts.profilerCommits += 1;
        }
    };

    currentFibers = new WeakSet<object>();
    activeCounts = emptyCommitCounts();
    trackingCommits = trackMount;

    const mountStart = performance.now();

    await act(async () => {
        const tree = createElement(
            UIProvider as ComponentType<{ i18n: typeof i18next }>,
            { i18n: i18next },
            createElement(
                ChatHostProvider,
                { host: WORKSPACE_CHAT_HOST },
                createElement(
                    ConnectionProvider as ComponentType<{ connection: typeof workspace.connection }>,
                    { connection: workspace.connection },
                    createElement(
                        CellViewContext.Provider,
                        { value: VIEW_ID },
                        createElement(Profiler, { id: 'canvas', onRender: onProfilerRender }, createElement(Canvas))
                    )
                )
            )
        );

        root.render(tree);
    });

    const mountWallMs = performance.now() - mountStart;
    const mountActualDurationMs = profilerActualDurationMs;
    const mountCommits = {
        ...activeCounts,
        nodeFrameById: { ...activeCounts.nodeFrameById },
        nodeFrameContentById: { ...activeCounts.nodeFrameContentById },
        chatBodyById: { ...activeCounts.chatBodyById }
    };

    // Let async chat.attach / session.attach / fs.read effects settle before interactive scenarios.
    trackingCommits = false;
    await flushMicrotasks();

    // Ensure viewport and camera are settled after initial effects.
    await act(async () => {
        store.getState().setViewport(VIEWPORT);
        store.getState().setCamera(INITIAL_CAMERA);
    });

    return {
        host,
        store,
        machine,
        mountActualDurationMs,
        mountWallMs,
        mountCommits,
        resetProfiler(): void {
            profilerCommits = 0;
            profilerActualDurationMs = 0;
        },
        readProfiler(): { commits: number; actualDurationMs: number } {
            return { commits: profilerCommits, actualDurationMs: profilerActualDurationMs };
        },
        async close(): Promise<void> {
            trackingCommits = false;
            await act(async () => {
                root.unmount();
            });
            host.remove();
            showStart();
            dropMachine(BENCH_ENDPOINT.id);
            disconnect();
            defaultCanvases.focus(null);
            defaultCanvases.keep([]);
            useChats.setState({ byKey: {}, statusByKey: {} });
            useDocument.setState({ activeViewId: null, layout: null });
            useProjectList.getState().setProjects(BENCH_ENDPOINT.id, []);
            forgetCachedList(BENCH_ENDPOINT.id);
            useToasts.setState({ toasts: [] });
            useUi.getState().setSettings({ open: false });
        }
    };
}

function round(value: number, digits = 3): number {
    const scale = 10 ** digits;

    return Math.round(value * scale) / scale;
}

function percentile(values: readonly number[], p: number): number {
    if (values.length === 0) {
        return 0;
    }

    const sorted = [...values].sort((a, b) => a - b);
    const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));

    return sorted[index]!;
}

function median(values: readonly number[]): number {
    if (values.length === 0) {
        return 0;
    }

    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);

    return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function panZoomSequence(frames: number): Array<{ x: number; y: number; zoom: number }> {
    const sequence: Array<{ x: number; y: number; zoom: number }> = [];

    for (let i = 0; i < frames; i++) {
        if (i < 30) {
            // Smooth diagonal pan across the canvas at steady zoom.
            const t = (i + 1) / 30;
            sequence.push({ x: Math.round(-1440 * t), y: Math.round(-840 * t), zoom: 0.65 });
        } else {
            // Smooth zoom sweep with focal pan, staying above standard render-distance threshold (0.4).
            const t = (i - 29) / 30;
            const wave = Math.sin(t * Math.PI);
            const zoom = round(0.65 + wave * 0.45 - (1 - wave) * 0.12, 4);
            sequence.push({ x: Math.round(-1440 * (1 - t)), y: Math.round(-840 * (1 - t)), zoom });
        }
    }

    return sequence;
}

function buildStreamChunks(ticks: number): string[] {
    const chunks: string[] = [];

    for (let i = 0; i < ticks; i++) {
        if (i % 12 === 0) {
            chunks.push(`\n### Step ${i / 12 + 1}\n- Checking render pass ${i} `);
        } else if (i % 12 === 6) {
            chunks.push(`\n\`\`\`ts\nconst frame${i} = ${i * 16};\n\`\`\`\n`);
        } else {
            chunks.push(`Streaming chunk ${String(i).padStart(2, '0')} with incremental markdown text. `);
        }
    }

    return chunks;
}

function sumExcept(map: Record<string, number>, excludedId: string): number {
    let total = 0;

    for (const [id, count] of Object.entries(map)) {
        if (id !== excludedId) {
            total += count;
        }
    }

    return total;
}

interface BurstRunSample {
    totalWallMs: number;
    totalActualDurationMs: number;
    perStepWallMs: number[];
    perStepActualDurationMs: number[];
}

function beginCounting(): void {
    activeCounts = emptyCommitCounts();
    trackingCommits = true;
}

function endCounting(): CommitCounts {
    trackingCommits = false;

    return {
        ...activeCounts,
        nodeFrameById: { ...activeCounts.nodeFrameById },
        nodeFrameContentById: { ...activeCounts.nodeFrameContentById },
        chatBodyById: { ...activeCounts.chatBodyById }
    };
}

async function runPanZoomBurst(mounted: MountedCanvas, cameras: ReadonlyArray<{ x: number; y: number; zoom: number }>): Promise<BurstRunSample> {
    await act(async () => {
        mounted.store.getState().setCamera(INITIAL_CAMERA);
    });
    mounted.resetProfiler();

    const perStepWallMs: number[] = [];
    const perStepActualDurationMs: number[] = [];
    const start = performance.now();

    for (const camera of cameras) {
        const beforeActual = mounted.readProfiler().actualDurationMs;
        const stepStart = performance.now();

        await act(async () => {
            mounted.store.getState().setCamera(camera);
        });

        perStepWallMs.push(performance.now() - stepStart);
        perStepActualDurationMs.push(mounted.readProfiler().actualDurationMs - beforeActual);
    }

    const totalWallMs = performance.now() - start;
    const totalActualDurationMs = mounted.readProfiler().actualDurationMs;

    await act(async () => {
        mounted.store.getState().setCamera(INITIAL_CAMERA);
    });

    return { totalWallMs, totalActualDurationMs, perStepWallMs, perStepActualDurationMs };
}

async function runSingleNodeDragBurst(mounted: MountedCanvas, targetId: string, frames: number): Promise<BurstRunSample> {
    const half = Math.floor(frames / 2);

    await act(async () => {
        const state = mounted.store.getState();
        state.select([targetId]);
        state.setBodyFocus(null);
    });
    mounted.resetProfiler();

    const perStepWallMs: number[] = [];
    const perStepActualDurationMs: number[] = [];
    const start = performance.now();

    for (let i = 0; i < frames; i++) {
        const dx = i < half ? 16 : -16;
        const dy = i < half ? 8 : -8;
        const beforeActual = mounted.readProfiler().actualDurationMs;
        const stepStart = performance.now();

        await act(async () => {
            mounted.store.getState().moveSelected(dx, dy, i === 0);
        });

        perStepWallMs.push(performance.now() - stepStart);
        perStepActualDurationMs.push(mounted.readProfiler().actualDurationMs - beforeActual);
    }

    const totalWallMs = performance.now() - start;
    const totalActualDurationMs = mounted.readProfiler().actualDurationMs;

    await act(async () => {
        mounted.store.getState().settleMove();
        mounted.store.getState().clearSelection();
    });

    return { totalWallMs, totalActualDurationMs, perStepWallMs, perStepActualDurationMs };
}

async function runSelectionFocusChurn(mounted: MountedCanvas, targets: readonly string[]): Promise<BurstRunSample> {
    const initialOrder = [...mounted.store.getState().order];

    await act(async () => {
        const state = mounted.store.getState();
        state.clearSelection();
        state.setBodyFocus(null);
    });
    mounted.resetProfiler();

    const perStepWallMs: number[] = [];
    const perStepActualDurationMs: number[] = [];
    const start = performance.now();

    for (const id of targets) {
        const beforeActual = mounted.readProfiler().actualDurationMs;
        const stepStart = performance.now();

        await act(async () => {
            mounted.store.getState().activateNode(id);
        });

        perStepWallMs.push(performance.now() - stepStart);
        perStepActualDurationMs.push(mounted.readProfiler().actualDurationMs - beforeActual);
    }

    const totalWallMs = performance.now() - start;
    const totalActualDurationMs = mounted.readProfiler().actualDurationMs;

    await act(async () => {
        mounted.store.setState({ order: initialOrder, selection: [], bodyFocusId: null, navigationId: null });
    });

    return { totalWallMs, totalActualDurationMs, perStepWallMs, perStepActualDurationMs };
}

async function runChatStreamingSpillover(mounted: MountedCanvas, chunks: readonly string[], runIndex: number): Promise<BurstRunSample> {
    const itemId = `${STREAM_ITEM_ID}-run-${runIndex}`;
    let seq = runIndex * 100 + 10;

    await act(async () => {
        mounted.machine.emit('chat.event', {
            chatId: STREAM_CHAT_ID,
            seq: seq++,
            event: {
                type: 'item',
                item: { id: itemId, kind: 'assistant', createdAt: seq, turnId: `turn-${runIndex}`, text: '', streaming: true }
            }
        });
    });

    mounted.resetProfiler();

    const perStepWallMs: number[] = [];
    const perStepActualDurationMs: number[] = [];
    const start = performance.now();

    for (let i = 0; i < chunks.length; i++) {
        const beforeActual = mounted.readProfiler().actualDurationMs;
        const stepStart = performance.now();

        await act(async () => {
            mounted.machine.emit('chat.event', {
                chatId: STREAM_CHAT_ID,
                seq: seq++,
                event: { type: 'delta', itemId, text: chunks[i]! }
            });

            if (i % 10 === 9) {
                mounted.machine.emit('chat.status', {
                    chatId: STREAM_CHAT_ID,
                    info: chatInfoOf(STREAM_CHAT_ID, {
                        status: 'running',
                        running: true,
                        activeTurnId: `turn-${runIndex}`,
                        usage: { turns: 2, contextTokens: 5_000 + i * 120, contextWindow: 200_000, costUsd: 0.03 }
                    })
                });
            }
        });

        perStepWallMs.push(performance.now() - stepStart);
        perStepActualDurationMs.push(mounted.readProfiler().actualDurationMs - beforeActual);
    }

    const totalWallMs = performance.now() - start;
    const totalActualDurationMs = mounted.readProfiler().actualDurationMs;
    const chatRow = useChats.getState().byKey[`${BENCH_ENDPOINT.id}:${STREAM_CHAT_ID}`];
    const streamedItem = chatRow?.items[itemId];

    if (streamedItem === undefined || streamedItem.kind !== 'assistant' || streamedItem.text.length < 1_000) {
        throw new Error(`Expected streamed chat item ${itemId} to receive all chunks`);
    }

    return { totalWallMs, totalActualDurationMs, perStepWallMs, perStepActualDurationMs };
}

function measureEdgeRoutingMicro(
    store: CanvasStore,
    targetId: string,
    frames: number,
    runs: number
): {
    total60FramesMs: number;
    perFrameP50Ms: number;
    perFrameP95Ms: number;
    perFrameMaxMs: number;
    coldFullRouteMs: number;
} {
    const state = store.getState();
    const baseEdges: Edge[] = state.edges.map((edge) => ({ ...edge }));
    const baseNodes: Record<string, CanvasNode> = { ...state.nodes };
    const texts: Record<string, TextElement> = { ...state.texts };
    const hidden = new Set(state.hidden);
    const half = Math.floor(frames / 2);

    const runOneCold = (): number => {
        // Fresh edge object references bypass the WeakMap cache in `lineRoutes`.
        const freshEdges = baseEdges.map((edge) => ({ ...edge }));
        const freshNodes = { ...baseNodes };
        const start = performance.now();
        lineRoutes(freshEdges, freshNodes, texts, hidden);

        return performance.now() - start;
    };

    const runOneBurst = (): { totalMs: number; frameTimes: number[] } => {
        const edges = baseEdges.map((edge) => ({ ...edge }));
        let nodes: Record<string, CanvasNode> = { ...baseNodes };
        // Prime initial routes once before starting the 60-frame drag burst.
        lineRoutes(edges, nodes, texts, hidden);

        const frameTimes: number[] = [];
        const start = performance.now();

        for (let i = 0; i < frames; i++) {
            const dx = i < half ? 16 : -16;
            const dy = i < half ? 8 : -8;
            const current = nodes[targetId]!;
            nodes = { ...nodes, [targetId]: { ...current, x: current.x + dx, y: current.y + dy } };

            const frameStart = performance.now();
            lineRoutes(edges, nodes, texts, hidden);
            frameTimes.push(performance.now() - frameStart);
        }

        return { totalMs: performance.now() - start, frameTimes };
    };

    // Warmup passes.
    for (let w = 0; w < 3; w++) {
        runOneCold();
        runOneBurst();
    }

    const coldTotals: number[] = [];
    const burstTotals: number[] = [];
    const p50s: number[] = [];
    const p95s: number[] = [];
    const maxes: number[] = [];

    for (let r = 0; r < runs; r++) {
        coldTotals.push(runOneCold());
        const sample = runOneBurst();
        burstTotals.push(sample.totalMs);
        p50s.push(percentile(sample.frameTimes, 50));
        p95s.push(percentile(sample.frameTimes, 95));
        maxes.push(Math.max(...sample.frameTimes));
    }

    return {
        total60FramesMs: round(median(burstTotals)),
        perFrameP50Ms: round(median(p50s)),
        perFrameP95Ms: round(median(p95s)),
        perFrameMaxMs: round(median(maxes)),
        coldFullRouteMs: round(median(coldTotals))
    };
}

function measureCullingMicro(
    store: CanvasStore,
    cameras: ReadonlyArray<{ x: number; y: number; zoom: number }>,
    runs: number
): {
    total60FramesMs: number;
    perFrameP50Ms: number;
    perFrameP95Ms: number;
} {
    const baseState = store.getState();

    const runOne = (): { totalMs: number; frameTimes: number[] } => {
        const frameTimes: number[] = [];
        const start = performance.now();

        for (const camera of cameras) {
            const frameStart = performance.now();
            visibleNodeIds(baseState.nodes, camera, VIEWPORT);
            farNodeKey({ ...baseState, camera, viewport: VIEWPORT });
            frameTimes.push(performance.now() - frameStart);
        }

        return { totalMs: performance.now() - start, frameTimes };
    };

    for (let w = 0; w < 3; w++) {
        runOne();
    }

    const totals: number[] = [];
    const p50s: number[] = [];
    const p95s: number[] = [];

    for (let r = 0; r < runs; r++) {
        const sample = runOne();
        totals.push(sample.totalMs);
        p50s.push(percentile(sample.frameTimes, 50));
        p95s.push(percentile(sample.frameTimes, 95));
    }

    return {
        total60FramesMs: round(median(totals)),
        perFrameP50Ms: round(median(p50s)),
        perFrameP95Ms: round(median(p95s))
    };
}

function summarizeSamples(samples: readonly BurstRunSample[]): {
    totalWallMs: number;
    totalActualDurationMs: number;
    perFrameWallP50Ms: number;
    perFrameWallP95Ms: number;
    perFrameActualP50Ms: number;
    perFrameActualP95Ms: number;
} {
    return {
        totalWallMs: round(median(samples.map((sample) => sample.totalWallMs))),
        totalActualDurationMs: round(median(samples.map((sample) => sample.totalActualDurationMs))),
        perFrameWallP50Ms: round(median(samples.map((sample) => percentile(sample.perStepWallMs, 50)))),
        perFrameWallP95Ms: round(median(samples.map((sample) => percentile(sample.perStepWallMs, 95)))),
        perFrameActualP50Ms: round(median(samples.map((sample) => percentile(sample.perStepActualDurationMs, 50)))),
        perFrameActualP95Ms: round(median(samples.map((sample) => percentile(sample.perStepActualDurationMs, 95))))
    };
}

function formatTable(rows: ReadonlyArray<readonly string[]>): string {
    const widths = rows[0]!.map((_, col) => Math.max(...rows.map((row) => row[col]!.length)));
    const lines = rows.map((row, rowIndex) => {
        const formatted = row.map((cell, col) => (col === 0 ? cell.padEnd(widths[col]!) : cell.padStart(widths[col]!))).join('  ');

        if (rowIndex === 0) {
            const divider = widths.map((width) => '-'.repeat(width)).join('  ');

            return `${formatted}\n${divider}`;
        }

        return formatted;
    });

    return lines.join('\n');
}

async function main(): Promise<void> {
    // Silence noisy third-party logs (e.g. xterm focus/blur) and keep stdout strictly JSON.
    const originalConsoleLog = console.log;
    console.log = () => {};

    const runsArg = process.argv.find((arg) => arg.startsWith('--runs='));
    const parsedRuns = runsArg === undefined ? 3 : Number(runsArg.slice('--runs='.length));
    const measuredRuns = Number.isInteger(parsedRuns) && parsedRuns > 0 ? parsedRuns : 3;
    const microRuns = 11;

    await initClientRuntime();

    const fixture = buildHeavyFixture();
    const cameras = panZoomSequence(60);
    const selectionTargets = fixture.nonGroupIds.slice(0, 30);
    const streamChunks = buildStreamChunks(60);

    // Scenario 1: Heavy Canvas Initial Mount (1 warmup + 1 counting + N measured runs).
    const warmupMount = await mountHeavyCanvas(fixture, false);
    await warmupMount.close();

    // Counting pass also warms every interactive scenario before uninstrumented timing runs.
    const countingMount = await mountHeavyCanvas(fixture, true);
    const mountDomNodes = countingMount.host.querySelectorAll('*').length;
    const mountSvgPaths = countingMount.host.querySelectorAll('svg path').length;
    const mountRenderedNodes = countingMount.host.querySelectorAll('[data-node-id]').length;
    const mountCommits = countingMount.mountCommits;

    beginCounting();
    await runPanZoomBurst(countingMount, cameras);
    const panZoomCommits = endCounting();

    beginCounting();
    await runSingleNodeDragBurst(countingMount, fixture.dragTargetId, 60);
    const dragCommits = endCounting();

    beginCounting();
    await runSelectionFocusChurn(countingMount, selectionTargets);
    const selectionCommits = endCounting();

    beginCounting();
    await runChatStreamingSpillover(countingMount, streamChunks, 0);
    const streamCommits = endCounting();

    // Pure geometry / routing / culling micro-benchmarks (Scenario 6 + Scenario 2/3 CPU isolation).
    const edgeRoutingMicro = measureEdgeRoutingMicro(countingMount.store, fixture.dragTargetId, 60, microRuns);
    const cullingMicro = measureCullingMicro(countingMount.store, cameras, microRuns);

    await countingMount.close();

    // Measured timing passes for Scenario 1 (fresh mounts without fiber-hook overhead).
    const mountWallSamples: number[] = [];
    const mountActualSamples: number[] = [];

    for (let r = 0; r < measuredRuns; r++) {
        const instance = await mountHeavyCanvas(fixture, false);
        mountWallSamples.push(instance.mountWallMs);
        mountActualSamples.push(instance.mountActualDurationMs);
        await instance.close();
    }

    // Measured timing passes for Scenarios 2-5 on a warm persistent canvas (fiber-hook disabled).
    const timedCanvas = await mountHeavyCanvas(fixture, false);

    const panZoomSamples: BurstRunSample[] = [];
    const dragSamples: BurstRunSample[] = [];
    const selectionSamples: BurstRunSample[] = [];
    const streamSamples: BurstRunSample[] = [];

    for (let r = 0; r < measuredRuns; r++) {
        panZoomSamples.push(await runPanZoomBurst(timedCanvas, cameras));
        dragSamples.push(await runSingleNodeDragBurst(timedCanvas, fixture.dragTargetId, 60));
        selectionSamples.push(await runSelectionFocusChurn(timedCanvas, selectionTargets));
        streamSamples.push(await runChatStreamingSpillover(timedCanvas, streamChunks, r + 2));
    }

    await timedCanvas.close();

    const panZoomSummary = summarizeSamples(panZoomSamples);
    const dragSummary = summarizeSamples(dragSamples);
    const selectionSummary = summarizeSamples(selectionSamples);
    const streamSummary = summarizeSamples(streamSamples);

    const report = {
        meta: {
            measuredRuns,
            microRuns,
            viewport: VIEWPORT,
            initialCamera: INITIAL_CAMERA,
            fixture: fixture.counts,
            dragTargetId: fixture.dragTargetId,
            dragTargetEdges: fixture.dragEdgeCount
        },
        scenarios: {
            initialMount: {
                actualDurationMs: round(median(mountActualSamples)),
                wallMs: round(median(mountWallSamples)),
                domNodes: mountDomNodes,
                svgPaths: mountSvgPaths,
                renderedNodes: mountRenderedNodes,
                commits: {
                    profilerCommits: mountCommits.profilerCommits,
                    Canvas: mountCommits.Canvas,
                    NodeFrame: mountCommits.NodeFrame,
                    NodeFrameContent: mountCommits.NodeFrameContent,
                    EdgeLayer: mountCommits.EdgeLayer,
                    EdgeRow: mountCommits.EdgeRow,
                    Minimap: mountCommits.Minimap,
                    TextElementView: mountCommits.TextElementView,
                    DerivedCards: mountCommits.DerivedCards
                }
            },
            panZoomBurst60: {
                frames: cameras.length,
                ...panZoomSummary,
                cullingCpuMs: cullingMicro.total60FramesMs,
                commits: {
                    profilerCommits: panZoomCommits.profilerCommits,
                    Canvas: panZoomCommits.Canvas,
                    NodeFrame: panZoomCommits.NodeFrame,
                    NodeFrameContent: panZoomCommits.NodeFrameContent,
                    EdgeLayer: panZoomCommits.EdgeLayer,
                    EdgeRow: panZoomCommits.EdgeRow,
                    Minimap: panZoomCommits.Minimap,
                    TextElementView: panZoomCommits.TextElementView,
                    DerivedCards: panZoomCommits.DerivedCards
                }
            },
            singleNodeDragBurst60: {
                frames: 60,
                ...dragSummary,
                lineRoutesCpuMs: edgeRoutingMicro.total60FramesMs,
                commits: {
                    profilerCommits: dragCommits.profilerCommits,
                    Canvas: dragCommits.Canvas,
                    NodeFrame: dragCommits.NodeFrame,
                    NodeFrameContent: dragCommits.NodeFrameContent,
                    draggedNodeFrameRenders: dragCommits.nodeFrameById[fixture.dragTargetId] ?? 0,
                    siblingNodeFrameRenders: sumExcept(dragCommits.nodeFrameById, fixture.dragTargetId),
                    draggedNodeFrameContentRenders: dragCommits.nodeFrameContentById[fixture.dragTargetId] ?? 0,
                    siblingNodeFrameContentRenders: sumExcept(dragCommits.nodeFrameContentById, fixture.dragTargetId),
                    EdgeLayer: dragCommits.EdgeLayer,
                    EdgeRow: dragCommits.EdgeRow,
                    Minimap: dragCommits.Minimap,
                    TextElementView: dragCommits.TextElementView,
                    DerivedCards: dragCommits.DerivedCards
                }
            },
            selectionFocusChurn30: {
                switches: selectionTargets.length,
                ...selectionSummary,
                nodeFrameRendersPerClick: round(selectionCommits.NodeFrame / selectionTargets.length, 2),
                nodeFrameContentRendersPerClick: round(selectionCommits.NodeFrameContent / selectionTargets.length, 2),
                commits: {
                    profilerCommits: selectionCommits.profilerCommits,
                    Canvas: selectionCommits.Canvas,
                    NodeFrame: selectionCommits.NodeFrame,
                    NodeFrameContent: selectionCommits.NodeFrameContent,
                    EdgeLayer: selectionCommits.EdgeLayer,
                    EdgeRow: selectionCommits.EdgeRow,
                    Minimap: selectionCommits.Minimap,
                    TextElementView: selectionCommits.TextElementView,
                    DerivedCards: selectionCommits.DerivedCards
                }
            },
            chatStreamingSpillover60: {
                ticks: streamChunks.length,
                ...streamSummary,
                commits: {
                    profilerCommits: streamCommits.profilerCommits,
                    Canvas: streamCommits.Canvas,
                    NodeFrame: streamCommits.NodeFrame,
                    NodeFrameContent: streamCommits.NodeFrameContent,
                    targetNodeFrameRenders: streamCommits.nodeFrameById[STREAM_CHAT_ID] ?? 0,
                    siblingNodeFrameRenders: sumExcept(streamCommits.nodeFrameById, STREAM_CHAT_ID),
                    targetNodeFrameContentRenders: streamCommits.nodeFrameContentById[STREAM_CHAT_ID] ?? 0,
                    siblingNodeFrameContentRenders: sumExcept(streamCommits.nodeFrameContentById, STREAM_CHAT_ID),
                    ChatBody: streamCommits.ChatBody,
                    targetChatBodyRenders: streamCommits.chatBodyById[STREAM_CHAT_ID] ?? 0,
                    siblingChatBodyRenders: sumExcept(streamCommits.chatBodyById, STREAM_CHAT_ID),
                    EdgeLayer: streamCommits.EdgeLayer,
                    EdgeRow: streamCommits.EdgeRow,
                    Minimap: streamCommits.Minimap,
                    NeedsYouDots: streamCommits.NeedsYouDots,
                    DerivedCards: streamCommits.DerivedCards,
                    ChatBeside: streamCommits.ChatBeside
                }
            },
            edgeRoutingMicro: {
                frames: 60,
                nodes: fixture.counts.totalNodes,
                edges: fixture.counts.edges,
                ...edgeRoutingMicro,
                culling60FramesMs: cullingMicro.total60FramesMs,
                cullingPerFrameP50Ms: cullingMicro.perFrameP50Ms,
                cullingPerFrameP95Ms: cullingMicro.perFrameP95Ms
            }
        }
    };

    const table = formatTable([
        ['Scenario', 'Total ms', 'Actual ms', 'p50 ms', 'p95 ms', 'Key Counts'],
        [
            '1. Heavy Mount (60n/45e/12t)',
            `${report.scenarios.initialMount.wallMs}`,
            `${report.scenarios.initialMount.actualDurationMs}`,
            '-',
            '-',
            `dom=${mountDomNodes} svgPath=${mountSvgPaths} nodes=${mountRenderedNodes}`
        ],
        [
            '2. Pan & Zoom (60f)',
            `${panZoomSummary.totalWallMs}`,
            `${panZoomSummary.totalActualDurationMs}`,
            `${panZoomSummary.perFrameWallP50Ms}`,
            `${panZoomSummary.perFrameWallP95Ms}`,
            `Canvas=${panZoomCommits.Canvas} NF=${panZoomCommits.NodeFrame}/${panZoomCommits.NodeFrameContent} Edge=${panZoomCommits.EdgeLayer} Map=${panZoomCommits.Minimap} Txt=${panZoomCommits.TextElementView}`
        ],
        [
            '3. Single Node Drag (60f)',
            `${dragSummary.totalWallMs}`,
            `${dragSummary.totalActualDurationMs}`,
            `${dragSummary.perFrameWallP50Ms}`,
            `${dragSummary.perFrameWallP95Ms}`,
            `route=${edgeRoutingMicro.total60FramesMs}ms sibNF=${report.scenarios.singleNodeDragBurst60.commits.siblingNodeFrameRenders}/${report.scenarios.singleNodeDragBurst60.commits.siblingNodeFrameContentRenders} Edge=${dragCommits.EdgeLayer}/${dragCommits.EdgeRow}`
        ],
        [
            '4. Selection & Focus (30x)',
            `${selectionSummary.totalWallMs}`,
            `${selectionSummary.totalActualDurationMs}`,
            `${selectionSummary.perFrameWallP50Ms}`,
            `${selectionSummary.perFrameWallP95Ms}`,
            `NF/click=${report.scenarios.selectionFocusChurn30.nodeFrameRendersPerClick}/${report.scenarios.selectionFocusChurn30.nodeFrameContentRendersPerClick} Canvas=${selectionCommits.Canvas} Edge=${selectionCommits.EdgeLayer}`
        ],
        [
            '5. Chat Streaming (60t)',
            `${streamSummary.totalWallMs}`,
            `${streamSummary.totalActualDurationMs}`,
            `${streamSummary.perFrameWallP50Ms}`,
            `${streamSummary.perFrameWallP95Ms}`,
            `Canvas=${streamCommits.Canvas} sibNF=${report.scenarios.chatStreamingSpillover60.commits.siblingNodeFrameRenders}/${report.scenarios.chatStreamingSpillover60.commits.siblingNodeFrameContentRenders} Edge=${streamCommits.EdgeLayer} Map=${streamCommits.Minimap}`
        ],
        [
            '6. Edge Routing Micro (60f)',
            `${edgeRoutingMicro.total60FramesMs}`,
            '-',
            `${edgeRoutingMicro.perFrameP50Ms}`,
            `${edgeRoutingMicro.perFrameP95Ms}`,
            `cold=${edgeRoutingMicro.coldFullRouteMs}ms cull60=${cullingMicro.total60FramesMs}ms`
        ]
    ]);

    console.log = originalConsoleLog;
    process.stderr.write(`\nRuimte Canvas Render Benchmark (median of ${measuredRuns} runs, micro ${microRuns} runs)\n\n${table}\n\n`);
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    process.exit(0);
}

await main();
