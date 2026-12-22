import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { useChats } from '@adecore/agents-react/state';
import type { ProjectCanvasView } from '@ruimte/contracts';
import { act } from 'react';
import { onClientEvent } from '@/extensions/client-events';
import { focusedCanvas } from '@/state/canvas';
import { currentEndpointId } from '@/state/current-endpoint';
import { useDocument } from '@/state/document';
import { endpointKey } from '@/state/keys';
import { openCanvasPage, type CanvasPage } from '../../testing/canvas-page';
import { FakeMachine } from '../../testing/fake-machine';
import { idleChatInfo } from '../../testing/project-fixtures';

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

test('tells nothing of a chat on another machine of the pool that this workspace does not show', async () => {
    const statuses: string[] = [];
    const stop = onClientEvent('agent.status', ({ node }) => void statuses.push(node.id));
    const set = (key: string, id: string): void =>
        useChats.setState((state) => ({ statusByKey: { ...state.statusByKey, [key]: { info: { ...idleChatInfo(id), status: 'running' } } } }) as never);

    await act(async () => {
        set(endpointKey('another-machine', 'chat-there'), 'chat-there');
        set(endpointKey(currentEndpointId(), 'chat-here'), 'chat-here');
        stop();
        useChats.setState({ statusByKey: {} });
    });

    expect(statuses).toEqual(['chat-here']);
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
