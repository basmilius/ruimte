import { afterEach, describe, expect, test } from 'bun:test';
import type { Referables } from '@adecore/agents-react/chat';
import type { ProjectCanvasView, ProjectNode, ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { useReferables } from '@/chat/referables';
import { defaultCanvases } from '@/state/canvas';
import { useDocument } from '@/state/document';
import { mount, type Mounted } from '../../testing/dom';

function makeNode(id: string, kind: ProjectNode['kind'], title: string, extra: Partial<ProjectNode> = {}): ProjectNode {
    return { id, kind, title, x: 0, y: 0, w: 320, h: 240, ...extra } as ProjectNode;
}

const BOARD: ProjectCanvasView = {
    kind: 'canvas',
    id: 'board',
    name: 'Board',
    nodes: [
        makeNode('chat-1', 'chat', 'Lead'),
        makeNode('note-1', 'note', 'Notes'),
        makeNode('draw-1', 'drawing', 'Sketch', { viewId: 'sketch-view' }),
        makeNode('device-1', 'device', 'Phone'),
        makeNode('file-1', 'file', 'Readme')
    ],
    texts: [{ id: 'text-1', text: 'Goals\ndetails', x: 10, y: 20, size: 18 }],
    edges: [],
    layouts: []
};

interface Probed {
    canvas: ReturnType<typeof defaultCanvases.of>;
    renders(): number;
    latest(): Referables;
    names(): string[];
    /* How often the list was put together again, counted on a field only that reads. */
    reads(): number;
}

let page: Mounted | null = null;

async function probe(): Promise<Probed> {
    let reads = 0;
    let renders = 0;
    let latest: Referables | null = null;
    const sketch = { kind: 'drawing', id: 'sketch-view' };

    Object.defineProperty(sketch, 'name', {
        enumerable: true,
        get: () => {
            reads += 1;

            return 'Sketch';
        }
    });
    useDocument.setState({ views: [BOARD, sketch as unknown as ProjectView], activeViewId: 'board' });

    const canvas = defaultCanvases.of('board');

    canvas.getState().loadView(BOARD, null);

    function Probe() {
        /* oxlint-disable react/globals -- The probe counts its own renders and hands out what it read. */
        renders += 1;
        latest = useReferables('machine-a', 'chat-1');
        /* oxlint-enable react/globals */

        return null;
    }

    page = mount();
    await page.render(<Probe />);

    return {
        canvas,
        renders: () => renders,
        latest: () => latest!,
        names: () => latest!.items.map((item) => `${item.id}:${item.name}`),
        reads: () => reads
    };
}

afterEach(async () => {
    await page?.unmount();
    page = null;
    useDocument.setState({ views: [], activeViewId: null, layout: null });
    defaultCanvases.release('board');
});

describe('useReferables', () => {
    test('offers the nodes and texts on the canvas of the chat, then the views', async () => {
        const probed = await probe();

        expect(probed.names()).toEqual(['note-1:Notes', 'sketch-view:Sketch', 'text-1:Goals', 'board:Board']);
    });

    test('a drag or a resize of a node or a text puts no list together again', async () => {
        const probed = await probe();
        const readsBefore = probed.reads();
        const rendersBefore = probed.renders();
        const listBefore = probed.latest();

        await act(async () => {
            probed.canvas.getState().select(['note-1']);
            probed.canvas.getState().moveSelected(40, 60, true);
            probed.canvas.getState().moveSelected(20, 15);
            probed.canvas.getState().resizeNode('note-1', { x: 60, y: 75, w: 500, h: 420 });
            probed.canvas.getState().resizeText('text-1', 120, 300);
        });

        expect(probed.reads()).toBe(readsBefore);
        expect(probed.renders()).toBe(rendersBefore);
        expect(probed.latest()).toBe(listBefore);
    });

    test('a change that leaves every item as it was, such as a status, wakes no composer', async () => {
        const probed = await probe();
        const rendersBefore = probed.renders();
        const listBefore = probed.latest();

        await act(async () => {
            probed.canvas.setState((state) => ({ nodes: { ...state.nodes, 'note-1': { ...state.nodes['note-1']!, status: 'running' } } }));
        });

        expect(probed.renders()).toBe(rendersBefore);
        expect(probed.latest()).toBe(listBefore);
    });

    test('a rename and an edit of a text on the canvas on screen reach the list at once', async () => {
        const probed = await probe();

        await act(async () => {
            probed.canvas.getState().renameNode('note-1', 'Architecture');
        });

        expect(probed.names()).toContain('note-1:Architecture');

        await act(async () => {
            probed.canvas.getState().updateText('text-1', 'Milestones\nmore');
        });

        expect(probed.names()).toContain('text-1:Milestones');
    });

    test('a node that gets its device or its file is offered from then on', async () => {
        const probed = await probe();

        expect(probed.names()).not.toContain('device-1:Phone');
        expect(probed.names()).not.toContain('file-1:Readme');

        await act(async () => {
            probed.canvas.setState((state) => ({
                nodes: {
                    ...state.nodes,
                    'device-1': { ...state.nodes['device-1']!, device: { platform: 'ios', id: 'phone' } as never },
                    'file-1': { ...state.nodes['file-1']!, path: 'README.md' }
                }
            }));
        });

        expect(probed.names()).toContain('device-1:Phone');
        expect(probed.names()).toContain('file-1:Readme');
    });
});
