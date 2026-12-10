import { afterEach, describe, expect, test } from 'bun:test';
import type { EventMap, EventType, ProjectCanvasView, RequestMap, RequestType, Worktree } from '@ruimte/contracts';
import { act, Profiler } from 'react';
import { useGroupWorktrees } from '@/controllers/worktrees';
import { defaultCanvases, focusedCanvas } from '@/state/canvas';
import { WorkspaceEndpointContext } from '@/state/current-endpoint';
import { useProject } from '@/state/project';
import type { Transport } from '@/transport-api/transport';
import type { Connection } from '@/workspace/connections';
import { ConnectionContext } from '@/workspace/context';
import { mount, until, type Mounted } from '../../testing/dom';

const WORKTREES: Worktree[] = [
    { path: '/repo/.worktrees/alpha', branch: 'feat/alpha' },
    { path: '/repo/.worktrees/beta', branch: 'feat/beta' }
];

function fakeConnection(endpointId: string): Connection {
    const transport: Transport = {
        status: 'open',
        request: <T extends RequestType>(_type: T, _payload: RequestMap[T]['payload']) =>
            Promise.resolve({ worktrees: WORKTREES } as unknown as RequestMap[T]['result']),
        on:
            <E extends EventType>(_event: E, _handler: (payload: EventMap[E]) => void) =>
            () =>
                undefined,
        subscribeStatus: () => () => undefined
    };

    return { endpointId, transport } as Connection;
}

let page: Mounted | null = null;

afterEach(async () => {
    await page?.unmount();
    page = null;
    useProject.setState({ current: null } as never);
    defaultCanvases.keep([]);
});

describe('useGroupWorktrees', () => {
    test('ignores unrelated drags, same-cwd drags inside the group, and text edits, while updating when worktree membership changes', async () => {
        const connection = fakeConnection('wt-test');

        useProject.setState({
            current: {
                projectId: 'p1',
                name: 'Repo',
                color: '#000',
                folder: '/repo',
                lastOpenedAt: 0,
                closedAt: null,
                available: true,
                icon: { kind: 'initial', value: 'R' },
                nameSource: 'chosen'
            }
        } as never);

        const view: ProjectCanvasView = {
            kind: 'canvas',
            id: 'main',
            name: 'Main',
            nodes: [
                { id: 'g1', kind: 'group', title: 'Team', x: 0, y: 0, w: 800, h: 600 },
                { id: 'c1', kind: 'chat', title: 'Alpha', cwd: '/repo/.worktrees/alpha', x: 50, y: 50, w: 300, h: 200 },
                { id: 'c2', kind: 'chat', title: 'Beta', cwd: '/repo/.worktrees/beta', x: 1000, y: 50, w: 300, h: 200 },
                { id: 'n1', kind: 'note', title: 'Outside', x: 1400, y: 50, w: 200, h: 150 }
            ],
            texts: [],
            edges: [],
            layouts: []
        };
        const editor = focusedCanvas();
        editor.getState().loadView(view, null);

        let renders = 0;

        function Probe() {
            const worktrees = useGroupWorktrees('g1');

            return <p>{worktrees.map((entry) => entry.branch).join(',')}</p>;
        }

        page = mount();
        await page.render(
            <ConnectionContext.Provider value={connection}>
                <WorkspaceEndpointContext.Provider value={connection.endpointId}>
                    <Profiler
                        id="group-worktrees"
                        onRender={() => {
                            renders += 1;
                        }}
                    >
                        <Probe />
                    </Profiler>
                </WorkspaceEndpointContext.Provider>
            </ConnectionContext.Provider>
        );
        await until(() => page?.host.textContent === 'feat/alpha');

        const afterReady = renders;

        // Drag an unrelated node outside the group.
        await act(async () => {
            const note = editor.getState().nodes.n1!;
            editor.setState({ nodes: { ...editor.getState().nodes, n1: { ...note, x: 1480, y: 120 } } });
        });
        expect(renders).toBe(afterReady);

        // Drag a member node slightly while keeping it inside the group.
        await act(async () => {
            const member = editor.getState().nodes.c1!;
            editor.setState({ nodes: { ...editor.getState().nodes, c1: { ...member, x: 90, y: 80 } } });
        });
        expect(renders).toBe(afterReady);

        // Mutate texts on the canvas.
        await act(async () => {
            editor.setState({
                texts: { t1: { id: 't1', x: 60, y: 60, text: 'Note', size: 16, font: 'sans' } }
            });
        });
        expect(renders).toBe(afterReady);

        // Drag a chat from another worktree into the group.
        await act(async () => {
            const incoming = editor.getState().nodes.c2!;
            editor.setState({ nodes: { ...editor.getState().nodes, c2: { ...incoming, x: 400, y: 100 } } });
        });

        expect(renders).toBe(afterReady + 1);
        expect(page.host.textContent).toBe('feat/alpha,feat/beta');
    });
});
