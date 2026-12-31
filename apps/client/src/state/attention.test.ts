import { describe, expect, test } from 'bun:test';
import { projectSidebarViews, type AgentStatus, type ChatInfo, type ProjectCanvasView, type PushAttentionEntry } from '@ruimte/contracts';
import {
    groupAttention,
    nextUnseen,
    readableNodes,
    seenNodes,
    settledSince,
    sidebarWaitingCount,
    sidebarWaitingNodes,
    startAttentionWatch,
    useAttention,
    visibleNodes,
    type AttentionPass
} from '@/state/attention';
import { defaultCanvases } from '@/state/canvas';
import { currentEndpointId } from '@/state/current-endpoint';
import { useDocument } from '@/state/document';
import { endpointKey } from '@/state/keys';
import { watchPushAttention } from '@/state/push-attention';
import type { StatusOf } from '@/state/sessions';
import { useSettings } from '@/state/settings';
import type { Transport } from '@/transport-api/transport';
import { agentInfoOf, chatStateOf, sessionOf } from '../../testing/agent-state';
import { chatInfoOf } from '../../testing/chat-info';
import { settleAll } from '../../testing/settle';
import { taskOf } from '../../testing/task';

const NOTHING_DELEGATED = { tasks: {}, sessions: {}, chats: {} };

function pass(input: Partial<AttentionPass>): AttentionPass {
    return {
        working: new Set(),
        previous: new Set(),
        needsYou: new Set(),
        seen: new Set(),
        unseen: new Set(),
        known: new Set(['local:a', 'local:b']),
        ...input
    };
}

function node(id: string, size = 200): { id: string; x: number; y: number; w: number; h: number } {
    return { id, x: 0, y: 0, w: size, h: size };
}

describe('what a person can read on a canvas', () => {
    const canvas = { camera: { x: 0, y: 0, zoom: 1 }, viewport: { w: 1000, h: 800 }, nodes: [node('a'), { ...node('b'), x: 4000 }] };

    test.each([
        ['a node in front of the camera, and not the one beside it', canvas, ['a']],
        ['only the maximized node, wherever it stands', { ...canvas, camera: { x: 0, y: 0, zoom: 0.1 }, maximized: 'b' }, ['b']],
        ['nothing while the editor has no size', { ...canvas, viewport: { w: 0, h: 0 } }, []],
        ['nothing zoomed further out than reading', { ...canvas, camera: { x: 0, y: 0, zoom: 0.2 } }, []],
        ['nothing folded into a collapsed group', { ...canvas, hidden: new Set(['a']) }, []],
        ['nothing past the edge of the viewport, however close', { ...canvas, camera: { x: -1400, y: 0, zoom: 1 } }, []]
    ])('%s', (_name, sight, expected) => {
        expect(readableNodes(sight)).toEqual(expected);
    });

    /* The render distance is about what the machine can draw; a person on a far distance who sees a
       live page at 0.3 is still not close enough to have read it. */
    test('the line of reading stays at 0.4 whatever render distance this client chose', () => {
        const previous = useSettings.getState().canvasRenderDistance;
        useSettings.setState({ canvasRenderDistance: 'far' });
        try {
            expect(readableNodes({ ...canvas, camera: { x: 0, y: 0, zoom: 0.3 } })).toEqual([]);
            expect(readableNodes({ ...canvas, camera: { x: 0, y: 0, zoom: 0.4 } })).toEqual(['a']);
        } finally {
            useSettings.setState({ canvasRenderDistance: previous });
        }
    });

    /* An agent reads a node's title and content, not its pixels, so the zoom a person needs to read
       one says nothing about what an agent can see. Everything else about sight still holds. */
    test('a caller that does not need to read keeps what a zoomed-out camera has in front of it', () => {
        const far = { ...canvas, camera: { x: 0, y: 0, zoom: 0.2 } };
        expect(visibleNodes(far, { readable: false })).toEqual(['a', 'b']);
        expect(visibleNodes({ ...far, hidden: new Set(['a']) }, { readable: false })).toEqual(['b']);
        expect(visibleNodes({ ...far, viewport: { w: 0, h: 0 } }, { readable: false })).toEqual([]);
    });
});

test('what counts as seen is every view standing in a cell, and nothing while another window has the keyboard', () => {
    expect([...seenNodes(true, [['a'], ['b', 'c']])]).toEqual(['a', 'b', 'c']);
    expect(seenNodes(false, [['a'], ['b']]).size).toBe(0);
});

describe('which turns ended', () => {
    test.each([
        ['an agent that was working and is not any more', {}, ['local:a']],
        ['one still working did not', { working: new Set(['local:a']) }, []],
        ['one that stopped to ask did not, needs-you says so', { needsYou: new Set(['local:a']) }, []],
        ['a node that left the project did not', { previous: new Set(['local:gone']) }, []]
    ])('%s', (_name, input, expected) => {
        expect(settledSince(pass({ previous: new Set(['local:a']), ...input }))).toEqual(expected);
    });
});

describe('the marks', () => {
    test.each([
        ['a turn that ended out of sight leaves one', { previous: new Set(['local:a']) }, ['local:a']],
        ['a turn that ended in front of a person leaves none', { previous: new Set(['local:a']), seen: new Set(['local:a']) }, []],
        ['a mark stays until somebody looks', { unseen: new Set(['local:a']) }, ['local:a']],
        ['looking at a marked node takes the mark off', { unseen: new Set(['local:a']), seen: new Set(['local:a']) }, []],
        ['an agent working again drops its mark', { unseen: new Set(['local:a']), working: new Set(['local:a']) }, []],
        ['a node that starts asking drops it', { unseen: new Set(['local:a']), needsYou: new Set(['local:a']) }, []],
        ['a node that left the project takes its mark with it', { unseen: new Set(['local:gone']) }, []]
    ])('%s', (_name, input, expected) => {
        expect([...nextUnseen(pass(input))]).toEqual(expected);
    });
});

describe('the counts', () => {
    const nodes: StatusOf[] = [
        { id: 't1', kind: 'terminal' },
        { id: 't2', kind: 'terminal' },
        { id: 'c1', kind: 'chat' }
    ];

    test('an agent in the middle of a turn is working, on a terminal and in a chat alike', () => {
        const groups = groupAttention(nodes, { 'local:t1': sessionOf(agentInfoOf('running')) }, { 'local:c1': chatStateOf('running') }, 'local', {}, {});
        expect(groups.working).toEqual(['t1', 'c1']);
    });

    test('a marked node counts as finished, and a mark of another machine is about another node', () => {
        expect(groupAttention(nodes, {}, {}, 'local', { 'local:t2': true }, {}).finished).toEqual(['t2']);
        expect(groupAttention(nodes, {}, {}, 'local', { 'Xk3p:t2': true }, {}).finished).toEqual([]);
    });

    test('a marked chat has not finished while a child agent works for it', () => {
        const task = taskOf('Write tests', { parentId: 'c1', childId: 'helper' });
        const finished = (tasks: Parameters<typeof groupAttention>[6]): string[] =>
            groupAttention(nodes, {}, { 'local:c1': chatStateOf('idle') }, 'local', { 'local:c1': true }, {}, tasks).finished;

        expect(finished({})).toEqual(['c1']);
        expect(finished({ local: { [task.id]: task } })).toEqual([]);
    });

    describe('a chat whose last turn stopped', () => {
        const chat: StatusOf[] = [{ id: 'c1', kind: 'chat' }];
        const seenAndUnseen: Record<string, true>[] = [{}, { 'local:c1': true }];
        const statesOf = (patch: Partial<ChatInfo>, status: AgentStatus = 'idle'): string[][] =>
            seenAndUnseen.map((unseen) => {
                const groups = groupAttention(chat, {}, { 'local:c1': chatStateOf(status, patch) }, 'local', unseen, {});

                return (['needsYou', 'working', 'failed', 'paused', 'finished'] as const).filter((state) => groups[state].length > 0);
            });

        test.each<[string, Partial<ChatInfo>, string[], string[]]>([
            ['on an error failed', { failure: { at: 1, kind: 'error' } }, ['failed'], ['failed']],
            ['on an overload failed', { failure: { at: 1, kind: 'overload' }, limit: { kind: 'overload' } }, ['failed'], ['failed']],
            ['on an overload it tries again is paused', { limit: { kind: 'overload' }, resumeAt: 2 }, ['paused'], ['paused']],
            ['on a usage limit is paused', { failure: { at: 1, kind: 'usage' }, limit: { kind: 'usage' } }, ['paused'], ['paused']],
            ['because a person stopped it finished', {}, [], ['finished']],
            ['on an overload, on a machine that names no failure, finished', { limit: { kind: 'overload' } }, [], ['finished']],
            [
                'on an error with a command still running works and failed',
                { failure: { at: 1, kind: 'error' }, background: [{ id: 'b', kind: 'shell', description: 'dev', command: 'dev', startedAt: 1 }] },
                ['working', 'failed'],
                ['working', 'failed']
            ]
        ])('%s, looked at or not', (_name, patch, seen, unseen) => {
            expect(statesOf(patch)).toEqual([seen, unseen]);
        });

        test('with an error as its status alone failed until somebody looked', () => {
            expect(statesOf({}, 'error')).toEqual([[], ['failed']]);
        });
    });

    test('the badge is everything waiting to be looked at, and never the same node twice', () => {
        const groups = groupAttention(
            nodes,
            { 'local:t1': sessionOf(agentInfoOf('needs-you')), 'local:t2': sessionOf(agentInfoOf('running')) },
            {},
            'local',
            {
                'local:t1': true,
                'local:c1': true
            },
            {}
        );
        expect([...groups.needsYou, ...groups.finished]).toEqual(['t1', 'c1']);
    });

    test('a snoozed node waits outside every count, and a snooze on another machine leaves it counted', () => {
        const groups = groupAttention(nodes, { 'local:t1': sessionOf(agentInfoOf('needs-you')) }, {}, 'local', {}, { 'local:t1': 2_000 });
        expect(groups.needsYou).toEqual([]);
        expect(groups.snoozed).toEqual(['t1']);
        expect(groupAttention(nodes, { 'local:t1': sessionOf(agentInfoOf('needs-you')) }, {}, 'local', {}, { 'Xk3p:t1': 2_000 }).needsYou).toEqual(['t1']);
    });

    test('a hidden child agent that waits on a person counts on its parent, and a child in sight only on itself', () => {
        const tasks = { local: { k1: taskOf('k1', { parentId: 'c1', childId: 'hidden' }), k2: taskOf('k2', { parentId: 'c1', childId: 't1' }) } };
        const parent = groupAttention(nodes, {}, { 'local:hidden': chatStateOf('needs-you') }, 'local', {}, {}, tasks);
        const shown = groupAttention(nodes, { 'local:t1': sessionOf(agentInfoOf('needs-you')) }, {}, 'local', {}, {}, tasks);

        expect(parent.needsYou).toEqual(['c1']);
        expect(shown.needsYou).toEqual(['t1']);
    });
});

test('compact project counts use current statuses, count a session once and keep snoozes on their own machine', () => {
    const views = projectSidebarViews(
        [
            { kind: 'chat', id: 'c1', name: 'Notes', node: {} },
            { kind: 'terminal', id: 't1', name: 'Build', node: {} }
        ],
        []
    );
    const statuses = { 'chat:c1': 'running', 'terminal:t1': 'needs-you' } as const;

    expect(sidebarWaitingCount([...views, ...views], statuses, NOTHING_DELEGATED, 'local', {})).toBe(1);
    expect(sidebarWaitingCount(views, statuses, NOTHING_DELEGATED, 'local', { 'other:t1': 2_000 })).toBe(1);
    expect(sidebarWaitingCount(views, statuses, NOTHING_DELEGATED, 'local', { 'local:t1': 2_000 })).toBe(0);
    expect(sidebarWaitingCount(views, {}, NOTHING_DELEGATED, 'local', {})).toBe(0);
});

test('a background chat counts for its hidden sub-agent that waits, until it is snoozed', () => {
    const views = projectSidebarViews([{ kind: 'chat', id: 'lead', name: 'Release plan', node: {} }], []);
    const delegated = {
        tasks: { local: { k1: taskOf('k1', { projectId: 'p2', childId: 'hidden' }) } },
        sessions: {},
        chats: { 'local:hidden': { info: chatInfoOf('hidden', { status: 'needs-you' }) } }
    };
    const statuses = { 'chat:lead': 'running', 'chat:hidden': 'needs-you' } as const;

    expect(sidebarWaitingNodes(views, statuses, delegated, 'local', {})).toEqual([{ id: 'lead', kind: 'chat', title: 'Release plan', viewId: 'lead' }]);
    expect(sidebarWaitingCount(views, statuses, delegated, 'local', { 'local:lead': 2_000 })).toBe(0);
});

test('a background design counts later chats under their own status and snooze ids', () => {
    const views = projectSidebarViews(
        [
            {
                kind: 'design',
                id: 'design',
                name: 'Onboarding',
                path: 'onboarding',
                node: {},
                chats: [
                    { id: 'review', name: 'Review', node: {} },
                    { id: 'copy', name: 'Copy', node: {} }
                ]
            }
        ],
        []
    );
    const statuses = { 'chat:design': 'running', 'chat:review': 'needs-you', 'chat:copy': 'needs-you' } as const;

    expect(sidebarWaitingCount(views, statuses, NOTHING_DELEGATED, 'local', {})).toBe(2);
    expect(sidebarWaitingCount(views, statuses, NOTHING_DELEGATED, 'local', { 'local:review': 2_000 })).toBe(1);
    expect(sidebarWaitingNodes([...views, ...views], statuses, NOTHING_DELEGATED, 'local', { 'local:review': 2_000 })).toEqual([
        { id: 'copy', kind: 'chat', title: 'Onboarding', viewId: 'design', design: true }
    ]);
    expect(sidebarWaitingCount(views, { 'chat:design': 'needs-you' }, NOTHING_DELEGATED, 'local', {})).toBe(1);
});

describe('startAttentionWatch camera fast-path', () => {
    function stubBrowserGlobals() {
        const originals = new Map(['window', 'document', 'requestAnimationFrame'].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
        const queued: FrameRequestCallback[] = [];

        Object.defineProperty(globalThis, 'window', {
            configurable: true,
            value: { addEventListener() {}, removeEventListener() {} }
        });
        Object.defineProperty(globalThis, 'document', {
            configurable: true,
            value: { hasFocus: () => true }
        });
        Object.defineProperty(globalThis, 'requestAnimationFrame', {
            configurable: true,
            value: (cb: FrameRequestCallback) => {
                queued.push(cb);

                return queued.length;
            }
        });

        const flushFrames = (): void => {
            while (queued.length > 0) {
                queued.shift()?.(0);
            }
        };

        const restore = (): void => {
            for (const [key, descriptor] of originals) {
                if (descriptor) {
                    Object.defineProperty(globalThis, key, descriptor);
                } else {
                    Reflect.deleteProperty(globalThis, key);
                }
            }
        };

        return { queued, flushFrames, restore };
    }

    function fakePushTransport(entries: PushAttentionEntry[]): Transport {
        return {
            status: 'open',
            on: () => () => undefined,
            subscribeStatus: () => () => undefined,
            request: async (type: string) => (type === 'push.attention' ? { entries } : {})
        } as unknown as Transport;
    }

    test('skips camera-only canvas passes when no unseen marks or unread push notifications exist, and runs them once either exists', async () => {
        const { queued, flushFrames, restore } = stubBrowserGlobals();
        const endpointId = currentEndpointId();
        const view: ProjectCanvasView = {
            kind: 'canvas',
            id: 'main',
            name: 'Main',
            nodes: [{ id: 'n1', kind: 'chat', title: 'One', x: 0, y: 0, w: 300, h: 200 }],
            texts: [],
            edges: [],
            layouts: []
        };
        const editor = defaultCanvases.of('main');
        let stopAttention = () => {};
        let stopPush = () => {};

        try {
            useAttention.setState({ unseen: {} });
            useDocument.setState({ views: [view] } as never);
            editor.getState().loadView(view, null);
            stopAttention = startAttentionWatch();

            expect(queued).toHaveLength(0);

            editor.getState().panBy(40, 20);
            expect(queued).toHaveLength(0);

            editor.getState().renameNode('n1', 'Renamed');
            expect(queued).toHaveLength(1);
            flushFrames();

            useAttention.getState().setUnseen(new Set([endpointKey(endpointId, 'n1')]));
            editor.getState().panBy(10, 0);
            expect(queued).toHaveLength(1);
            flushFrames();

            useAttention.setState({ unseen: {} });
            editor.getState().panBy(10, 0);
            expect(queued).toHaveLength(0);

            stopPush = watchPushAttention(endpointId, fakePushTransport([{ nodeId: 'n1', issuedAt: 100, readThrough: 0 }]));
            await settleAll();
            queued.length = 0;

            editor.getState().panBy(15, 0);
            expect(queued).toHaveLength(1);
        } finally {
            stopPush();
            stopAttention();
            useAttention.setState({ unseen: {} });
            useDocument.setState({ views: [] } as never);
            defaultCanvases.keep([]);
            restore();
        }
    });
});
