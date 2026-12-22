import { beforeEach, describe, expect, test } from 'bun:test';
import {
    MAX_CANVAS_NODES,
    MAX_PROJECT_VIEWS,
    NODE_SIZE,
    type ProjectCanvasView,
    type ProjectContent,
    type ProjectNode,
    type ProjectView
} from '@ruimte/contracts';
import type { AgentHost } from '../agent-calls/host.ts';
import type { IndexedPlace } from '../projects/project-index.ts';
import { extensionActionCall } from './context.ts';
import { serverActions } from './server-actions-test-helpers.ts';

const PLACE: IndexedPlace = { projectId: 'project-1', folder: '/nowhere', standing: 'outside', canvasId: null };

let content: ProjectContent;
let copied: string[];
let copyFails: boolean;

function note(id: string): ProjectNode {
    return { kind: 'note', id, title: id, x: 0, y: 0, w: 320, h: 200, body: 'Hi' } as ProjectNode;
}

function canvas(id: string, nodes: ProjectNode[]): ProjectCanvasView {
    return { kind: 'canvas', id, name: id, nodes, texts: [], edges: [], layouts: [] };
}

function nodesOn(id: string): ProjectNode[] {
    return (content.views.find((view) => view.id === id) as ProjectCanvasView).nodes;
}

/* Only what these handlers reach. */
function call() {
    const copy = async (_projectId: string, from: string, to: string): Promise<void> => {
        if (copyFails) {
            throw new Error('The disk is full');
        }

        copied.push(`${from} to ${content.views.some((view) => view.id === to) ? 'a view of the project' : 'nothing'}`);
    };
    const host = {
        projects: {
            machineOfNode: () => null,
            read: async () => content,
            revision: async () => 1,
            mutate: async (_projectId, apply) => {
                const mutation = await apply(content, { shared: [] });

                content = mutation.content ?? content;

                return mutation.result;
            }
        } as Partial<AgentHost['projects']>,
        lineage: { put: async () => undefined, madeBy: () => null } as Partial<AgentHost['lineage']>,
        machine: { agentsDeleteAnyView: false, nodeSize: (kind) => NODE_SIZE[kind] } as AgentHost['machine'],
        drawings: { copy } as Partial<AgentHost['drawings']>,
        diagrams: { copy } as Partial<AgentHost['diagrams']>
    } as Partial<AgentHost> as AgentHost;

    return extensionActionCall(host, PLACE, 'acme.probe');
}

beforeEach(() => {
    content = {
        name: 'Shop',
        color: '#123456',
        views: [canvas('main', [note('note-1')]), canvas('next', []), { kind: 'drawing', id: 'sketch', name: 'Sketch' }]
    };
    copied = [];
    copyFails = false;
});

describe('view.duplicate', () => {
    test('copies what a drawing holds once the project names the copy, right under the first', async () => {
        const { output } = (await serverActions.execute('view.duplicate', { viewId: 'sketch' }, call())) as { output: { viewId: string } };

        expect(copied).toEqual(['sketch to a view of the project']);
        expect(content.views.at(-1)).toMatchObject({ id: output.viewId, kind: 'drawing', name: 'Sketch copy' });
    });

    test('leaves no empty view under the name of a copy that failed', async () => {
        copyFails = true;

        expect(await serverActions.execute('view.duplicate', { viewId: 'sketch' }, call())).toMatchObject({ status: 'failed' });
        expect(content.views.map((view) => view.id)).toEqual(['main', 'next', 'sketch']);
    });

    test('is refused in a project that holds as many views as it may', async () => {
        const dividers = Array.from({ length: MAX_PROJECT_VIEWS - content.views.length }, (_, index): ProjectView => ({
            kind: 'separator',
            id: `line-${index}`
        }));

        content.views.push(...dividers);

        expect(await serverActions.execute('view.duplicate', { viewId: 'main' }, call())).toMatchObject({
            status: 'failed',
            error: { code: 'too-many-views' }
        });
        expect(content.views).toHaveLength(MAX_PROJECT_VIEWS);
    });
});

describe('nodes on a canvas', () => {
    test('the copy of a group holds nothing, so what is in the first stays there alone', async () => {
        content.views[0] = canvas('main', [
            note('note-1'),
            { kind: 'group', id: 'group-1', title: 'Both', x: -20, y: -20, w: 400, h: 300, memberIds: ['note-1'] } as ProjectNode
        ]);

        await serverActions.execute('node.duplicate', { viewId: 'main', nodeId: 'group-1' }, call());

        const copy = nodesOn('main').find((node) => node.kind === 'group' && node.id !== 'group-1') as { memberIds?: string[] };

        expect(copy.memberIds ?? []).toEqual([]);
        expect(nodesOn('main').filter((node) => node.kind !== 'group')).toHaveLength(1);
    });

    test('no copy is made of a terminal, whose command a person approved for that node alone', async () => {
        content.views[0] = canvas('main', [{ kind: 'terminal', id: 'shell', title: 'Shell', x: 0, y: 0, w: 320, h: 200, command: 'bun dev' } as ProjectNode]);

        expect(await serverActions.execute('node.duplicate', { viewId: 'main', nodeId: 'shell' }, call())).toMatchObject({ error: { code: 'not-duplicable' } });
        expect(nodesOn('main')).toHaveLength(1);
    });

    test('a full canvas takes neither a copy nor what comes from another canvas', async () => {
        const full = Array.from({ length: MAX_CANVAS_NODES }, (_, index) => note(`note-${index}`));

        content.views[0] = canvas('main', full);
        content.views[1] = canvas('next', [note('other')]);

        const move = { viewId: 'next', ids: ['other'], targetViewId: 'main', newViewName: null };

        expect(await serverActions.execute('node.duplicate', { viewId: 'main', nodeId: 'note-1' }, call())).toMatchObject({ error: { code: 'canvas-full' } });
        expect(await serverActions.execute('canvas.moveToView', move, call())).toMatchObject({ error: { code: 'canvas-full' } });
        expect(nodesOn('main')).toHaveLength(MAX_CANVAS_NODES);
        expect(nodesOn('next')).toHaveLength(1);
    });

    test('a text lands on the canvas as it was given', async () => {
        await serverActions.execute('canvasText.create', { viewId: 'main', text: 'Loose', at: { x: 48, y: 96 } }, call());

        expect((content.views[0] as ProjectCanvasView).texts).toEqual([expect.objectContaining({ x: 48, y: 96, text: 'Loose' })]);
    });
});
