import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import type { ProjectCanvasView } from '@ruimte/contracts';
import { act } from 'react';
import { onClientEvent } from '@/extensions/client-events';
import { defaultCanvases, focusedCanvas } from '@/state/canvas';
import { useDocument } from '@/state/document';
import { useProject } from '@/state/project';
import { openCanvasPage, type CanvasPage } from '../../testing/canvas-page';
import { FakeMachine } from '../../testing/fake-machine';

const MAIN: ProjectCanvasView = { kind: 'canvas', id: 'main', name: 'Main', nodes: [], texts: [], edges: [], layouts: [] };
const OTHER: ProjectCanvasView = { ...MAIN, id: 'other', name: 'Other' };
let canvas: CanvasPage;

beforeEach(async () => {
    canvas = await openCanvasPage(new FakeMachine(), [MAIN, OTHER], (host) => host.querySelector('[data-canvas-surface]') !== null);
});

afterEach(() => canvas.close());

test('follows the canvas that has the focus when the focus moves to another cell of the grid', async () => {
    const added: string[] = [];
    const stop = onClientEvent('node.added', ({ node }) => {
        added.push(node.id);
    });

    await act(async () =>
        useDocument.setState({
            layout: {
                columns: [
                    { size: 0.5, cells: [{ viewId: MAIN.id, size: 1 }] },
                    { size: 0.5, cells: [{ viewId: OTHER.id, size: 1 }] }
                ],
                focus: { column: 0, cell: 0 }
            }
        })
    );
    await act(async () => useDocument.getState().focusTowards('right'));

    const nodeId = await act(async () => focusedCanvas().getState().addNode('note', { x: 0, y: 0 }));

    stop();

    expect(focusedCanvas().getState().viewId).toBe(OTHER.id);
    expect(added).toEqual([nodeId as string]);
});

test('tells the selection of the canvas that gets the focus when it is another one', async () => {
    const heard: string[][] = [];

    await act(async () =>
        useDocument.setState({
            layout: {
                columns: [
                    { size: 0.5, cells: [{ viewId: MAIN.id, size: 1 }] },
                    { size: 0.5, cells: [{ viewId: OTHER.id, size: 1 }] }
                ],
                focus: { column: 0, cell: 0 }
            }
        })
    );

    const nodeId = (await act(async () => focusedCanvas().getState().addNode('note', { x: 0, y: 0 }))) as string;

    await act(async () => focusedCanvas().getState().select([nodeId]));

    const stop = onClientEvent('selection.changed', ({ nodes }) => void heard.push(nodes.map((node) => node.id)));

    await act(async () => useDocument.getState().focusTowards('right'));
    await act(async () => useDocument.getState().focusTowards('left'));
    stop();

    expect(heard).toEqual([[], [nodeId]]);
});

test('tells the nodes a person adds or takes away before the selection that comes with them', async () => {
    const heard: string[] = [];
    const stops = [
        onClientEvent('selection.changed', ({ nodes }) => void heard.push(`selected ${nodes.map((node) => node.id).join()}`)),
        onClientEvent('node.added', ({ node }) => void heard.push(`added ${node.id}`)),
        onClientEvent('node.removed', ({ node }) => void heard.push(`removed ${node.id}`))
    ];
    const nodeId = (await act(async () => focusedCanvas().getState().addNode('note', { x: 0, y: 0 }))) as string;

    await act(async () => focusedCanvas().getState().undo());
    stops.forEach((stop) => stop());

    expect(heard).toEqual([`added ${nodeId}`, `selected ${nodeId}`, `removed ${nodeId}`, 'selected ']);
});

test('reads the nodes of the project only while something follows them, and starts from what stands there then', async () => {
    const canvases = spyOn(defaultCanvases, 'subscribe');
    const heard: string[] = [];
    const others = [onClientEvent('project.opened', () => undefined), onClientEvent('view.opened', () => undefined)];

    try {
        expect(canvases).not.toHaveBeenCalled();

        const views = onClientEvent('view.added', () => undefined);
        const selection = onClientEvent('selection.changed', ({ nodes }) => void heard.push(`selected ${nodes.length}`));

        expect(canvases).not.toHaveBeenCalled();

        const nodeId = (await act(async () => focusedCanvas().getState().addNode('note', { x: 0, y: 0 }))) as string;
        const first = onClientEvent('node.added', ({ node }) => void heard.push(`added ${node.id}`));
        const second = onClientEvent('node.removed', ({ node }) => void heard.push(`removed ${node.id}`));

        expect(canvases).toHaveBeenCalledTimes(1);
        first();
        await act(async () => focusedCanvas().getState().undo());
        second();
        second();
        await act(async () => focusedCanvas().getState().redo());
        expect(heard).toEqual(['selected 1', `removed ${nodeId}`, 'selected 0']);

        const again = onClientEvent('node.added', ({ node }) => void heard.push(`added ${node.id}`));

        await act(async () => undefined);
        expect(canvases).toHaveBeenCalledTimes(2);
        expect(heard).toHaveLength(3);
        [again, views, selection].forEach((stop) => stop());
    } finally {
        others.forEach((stop) => stop());
        canvases.mockRestore();
    }
});

/* Every node and view event from here on, as `name id view`. */
function placesHeard(): { heard: string[]; stop: () => void } {
    const heard: string[] = [];
    const stops = [
        onClientEvent('node.added', ({ node }) => void heard.push(`added ${node.id} ${node.view.id}`)),
        onClientEvent('node.changed', ({ node }) => void heard.push(`changed ${node.id} ${node.view.id}`)),
        onClientEvent('node.removed', ({ node }) => void heard.push(`removed ${node.id}`))
    ];

    return { heard, stop: () => stops.forEach((stop) => stop()) };
}

test('tells a node that moves to another canvas as changed, whether that canvas is on screen or not', async () => {
    const nodeId = (await act(async () => focusedCanvas().getState().addNode('note', { x: 0, y: 0 }))) as string;
    const { heard, stop } = placesHeard();
    const node = focusedCanvas().getState().nodes[nodeId]!;

    await act(async () => {
        focusedCanvas().setState({ nodes: {}, order: [] });
        useDocument.setState({ views: [MAIN, { ...OTHER, nodes: [node] }] });
    });

    expect(heard).toEqual([`changed ${nodeId} ${OTHER.id}`]);

    await act(async () => {
        useDocument.setState({ views: [MAIN, OTHER] });
        focusedCanvas().setState({ nodes: { [nodeId]: node }, order: [nodeId] });
    });
    stop();

    expect(heard).toEqual([`changed ${nodeId} ${OTHER.id}`, `changed ${nodeId} ${MAIN.id}`]);
});

test('tells a node that a group takes in or hides, and says nothing of the text of a note', async () => {
    const nodeId = (await act(async () => focusedCanvas().getState().addNode('note', { x: 0, y: 0 }))) as string;
    const store = focusedCanvas();
    const { heard, stop } = placesHeard();
    const note = store.getState().nodes[nodeId]!;
    const group = { ...note, id: 'group-1', kind: 'group', x: note.x - 100, y: note.y - 100, w: note.w + 200, h: note.h + 200 } as typeof note;

    await act(async () => store.setState({ nodes: { [nodeId]: note, [group.id]: group }, order: [group.id, nodeId] }));
    expect(heard.toSorted()).toEqual([`added ${group.id} ${MAIN.id}`, `changed ${nodeId} ${MAIN.id}`]);

    heard.length = 0;
    await act(async () => store.setState({ hidden: new Set([nodeId]) }));
    expect(heard).toEqual([`changed ${nodeId} ${MAIN.id}`]);

    heard.length = 0;
    await act(async () => store.setState(({ nodes }) => ({ nodes: { ...nodes, [nodeId]: { ...nodes[nodeId]!, body: 'Plans' } } })));
    stop();
    expect(heard).toEqual([]);
});

test('tells a listener of the project that was open already, a moment after it started, and nothing once it stopped before', async () => {
    const heard: string[] = [];
    const project = useProject.getState().current?.projectId ?? '';
    const stopped = onClientEvent('project.opened', () => void heard.push('stopped'));
    const stop = onClientEvent('project.opened', ({ project: opened }) => void heard.push(opened.id));

    stopped();

    expect(heard).toEqual([]);

    await act(async () => undefined);
    stop();

    expect(heard).toEqual([project]);
});

test('tells a listener that starts inside another one of an opened project once', async () => {
    const heard: string[] = [];
    const current = useProject.getState().current!;
    const stops: (() => void)[] = [];

    await act(async () => useProject.setState({ current: null }));
    stops.push(
        onClientEvent('project.opened', () => {
            stops.push(onClientEvent('project.opened', ({ project }) => void heard.push(project.id)));
        })
    );
    await act(async () => useProject.setState({ current }));
    stops.forEach((stop) => stop());

    expect(heard).toEqual([current.projectId]);
});

test('tells every listener, also after one that throws', async () => {
    const heard: string[] = [];
    const quiet = spyOn(console, 'error').mockImplementation(() => undefined);
    const stops = [
        onClientEvent('view.opened', () => {
            throw new Error('Broken');
        }),
        onClientEvent('view.opened', ({ view }) => void heard.push(view?.id ?? ''))
    ];

    try {
        await act(async () => useDocument.setState({ activeViewId: OTHER.id }));
    } finally {
        stops.forEach((stop) => stop());
        quiet.mockRestore();
    }

    expect(heard).toEqual([OTHER.id]);
});
