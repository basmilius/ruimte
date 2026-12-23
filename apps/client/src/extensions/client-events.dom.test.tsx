import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import type { ProjectCanvasView } from '@ruimte/contracts';
import { act } from 'react';
import { onClientEvent } from '@/extensions/client-events';
import { focusedCanvas } from '@/state/canvas';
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
