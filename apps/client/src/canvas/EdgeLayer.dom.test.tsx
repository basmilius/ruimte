import { afterEach, describe, expect, test } from 'bun:test';
import type { ProjectCanvasView, ProjectNode, Task } from '@ruimte/contracts';
import { act, Profiler } from 'react';
import { EdgeLayer } from '@/canvas/EdgeLayer';
import { defaultCanvasStore, liveCanvas } from '@/state/canvas';
import { useEndpoints } from '@/state/endpoints';
import { taskEdgeLabel, useTasks } from '@/state/tasks';
import { menuItem, openCanvasPage, openContextMenu, type CanvasPage } from '../../testing/canvas-page';
import { clickOn, mount, pressKey, until } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';

const A: ProjectNode = { id: 'node-a', kind: 'chat', title: 'Lead', x: 0, y: 0, w: 320, h: 240 } as ProjectNode;
const B: ProjectNode = { id: 'node-b', kind: 'note', title: 'Notes', body: 'Hello', x: 520, y: 0, w: 320, h: 240 };
const C: ProjectNode = { id: 'node-c', kind: 'chat', title: 'Helper', x: 520, y: 360, w: 320, h: 240 } as ProjectNode;
const D: ProjectNode = { id: 'node-d', kind: 'note', title: 'Specs', body: 'Details', x: 0, y: 360, w: 320, h: 240 };

const MAIN: ProjectCanvasView = {
    kind: 'canvas',
    id: 'main',
    name: 'Main',
    nodes: [A, B, C, D],
    texts: [{ id: 'text-1', x: 200, y: 640, text: 'Note', size: 16 }],
    edges: [
        { id: 'edge-unlabeled', from: A.id, to: B.id },
        { id: 'edge-labeled', from: A.id, to: D.id, label: 'context' },
        { id: 'edge-task', from: A.id, to: C.id }
    ],
    layouts: []
};

function makeTask(id: string, parentId: string, childId: string, status: Task['status'], createdAt: number): Task {
    return {
        id,
        projectId: 'project',
        parentId,
        childId,
        title: id,
        prompt: id,
        status,
        result: null,
        createdAt,
        settledAt: status === 'open' ? null : createdAt + 1,
        wake: 'pending'
    };
}

let activeCanvas: CanvasPage | null = null;

afterEach(async () => {
    if (activeCanvas !== null) {
        await activeCanvas.close();
        activeCanvas = null;
    }

    useTasks.setState({ byEndpoint: {} });
});

describe('EdgeLayer', () => {
    test('does not re-render when selecting nodes or texts and skips label rows for unlabeled inactive edges', async () => {
        const page = mount();
        let renders = 0;

        try {
            defaultCanvasStore.getState().loadView(MAIN, null);

            await page.render(
                <Profiler
                    id="edge-layer"
                    onRender={() => {
                        renders++;
                    }}
                >
                    <EdgeLayer />
                </Profiler>
            );

            await until(() => page.host.querySelectorAll('[data-edge-layer="lines"] path.cursor-pointer').length === 3);

            // All 3 edges mount in the lines layer, while only the 1 labeled edge mounts a trigger in the labels layer.
            expect(page.host.querySelectorAll('[data-edge-layer="lines"] > g').length).toBe(3);
            expect(page.host.querySelectorAll('[data-edge-layer="labels"] > g').length).toBe(1);

            renders = 0;

            await act(async () => defaultCanvasStore.getState().select([A.id]));
            await act(async () => defaultCanvasStore.getState().select([B.id, C.id]));
            await act(async () => defaultCanvasStore.getState().select(['text-1']));
            await act(async () => defaultCanvasStore.getState().select([]));

            expect(renders).toBe(0);

            // Selecting an unlabeled edge re-renders and mounts its label row so the remove button appears.
            await act(async () => defaultCanvasStore.getState().select(['edge-unlabeled']));
            const afterEdgeSelect = renders;
            expect(afterEdgeSelect).toBeGreaterThan(0);
            expect(page.host.querySelectorAll('[data-edge-layer="labels"] > g').length).toBe(2);

            // Adding a node to the selection while the same edge remains selected does not re-render EdgeLayer.
            await act(async () => defaultCanvasStore.getState().select(['edge-unlabeled', A.id]));
            expect(renders).toBe(afterEdgeSelect);

            // Clearing the edge selection unmounts the temporary label row again.
            await act(async () => defaultCanvasStore.getState().select([]));
            expect(renders).toBeGreaterThan(afterEdgeSelect);
            expect(page.host.querySelectorAll('[data-edge-layer="labels"] > g').length).toBe(1);
        } finally {
            await page.unmount();
            defaultCanvasStore.getState().loadView({ kind: 'canvas', id: 'blank', name: 'Blank', nodes: [], texts: [], edges: [], layouts: [] }, null);
        }
    });

    test('right-clicking an unlabeled edge still opens the context menu and edits its label', async () => {
        activeCanvas = await openCanvasPage(
            new FakeMachine(),
            [MAIN],
            (host) => host.querySelectorAll('[data-edge-layer="lines"] path.cursor-pointer').length === 3
        );

        const unlabeledHitPath = activeCanvas.page.host.querySelectorAll('[data-edge-layer="lines"] path.cursor-pointer')[0]!;
        await openContextMenu(unlabeledHitPath);
        await clickOn(menuItem('Rename'));

        await until(() => activeCanvas!.page.host.querySelector('[data-edge-layer="labels"] input') !== null);
        const input = activeCanvas.page.host.querySelector('[data-edge-layer="labels"] input') as HTMLInputElement;
        input.value = 'reads from';
        await pressKey(input, 'Enter');

        await until(() => [...activeCanvas!.page.host.querySelectorAll('[data-edge-layer="labels"] span')].some((span) => span.textContent === 'reads from'));
        expect(liveCanvas(MAIN.id)?.edges.find((edge) => edge.id === 'edge-unlabeled')?.label).toBe('reads from');
    });

    test('keeps the menu opened from the remove button of a hovered line once the pointer leaves the line', async () => {
        activeCanvas = await openCanvasPage(
            new FakeMachine(),
            [MAIN],
            (host) => host.querySelectorAll('[data-edge-layer="lines"] path.cursor-pointer').length === 3
        );
        const host = activeCanvas.page.host;
        const removeButton = (): Element | null => host.querySelector('[data-edge-layer="labels"] button');

        await act(async () => {
            host.querySelectorAll('[data-edge-layer="lines"] path.cursor-pointer')[0]!.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
        });
        await until(() => removeButton() !== null);

        const button = removeButton()!;
        await openContextMenu(button);
        await act(async () => {
            button.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body }));
        });

        await until(() => removeButton() === null);
        await clickOn(menuItem('Remove'));
        await until(() => liveCanvas(MAIN.id)?.edges.every((edge) => edge.id !== 'edge-unlabeled') === true);
    });

    test('removes the line between two agents in one step, and one undo brings both ways back', async () => {
        const pair: ProjectCanvasView = {
            ...MAIN,
            edges: [
                { id: 'edge-there', from: A.id, to: C.id },
                { id: 'edge-back', from: C.id, to: A.id }
            ]
        };
        activeCanvas = await openCanvasPage(
            new FakeMachine(),
            [pair],
            (host) => host.querySelectorAll('[data-edge-layer="lines"] path.cursor-pointer').length === 1
        );

        await openContextMenu(activeCanvas.page.host.querySelector('[data-edge-layer="lines"] path.cursor-pointer')!);
        await clickOn(menuItem('Remove'));
        await until(() => liveCanvas(MAIN.id)?.edges.length === 0);

        await act(async () => liveCanvas(MAIN.id)!.undo());
        expect(liveCanvas(MAIN.id)?.edges.map((edge) => edge.id)).toEqual(['edge-there', 'edge-back']);
    });

    test('displays the label of the newest task along an edge', async () => {
        activeCanvas = await openCanvasPage(
            new FakeMachine(),
            [MAIN],
            (host) => host.querySelectorAll('[data-edge-layer="lines"] path.cursor-pointer').length === 3
        );
        const endpointId = useEndpoints.getState().activeId;

        await act(async () => {
            useTasks.getState().setProjectTasks(endpointId, 'project', [makeTask('t-old', A.id, C.id, 'done', 10), makeTask('t-new', A.id, C.id, 'open', 20)]);
        });

        const expectedLabel = taskEdgeLabel('open');
        await until(() => [...activeCanvas!.page.host.querySelectorAll('[data-edge-layer="labels"] span')].some((span) => span.textContent === expectedLabel));
    });
});
