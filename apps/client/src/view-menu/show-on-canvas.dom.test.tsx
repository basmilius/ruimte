import { afterEach, expect, test } from 'bun:test';
import type { ProjectCanvasView, ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { focusedCanvas } from '@/state/canvas';
import { useDocument } from '@/state/document';
import { startSessionLifecycle } from '@/workspace/session-lifecycle';
import { openContextMenu } from '../../testing/canvas-page';
import { mount, until, type Mounted } from '../../testing/dom';
import { menuItemNamed } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const MAIN: ProjectCanvasView = { kind: 'canvas', id: 'main', name: 'Main', nodes: [], texts: [], edges: [], layouts: [] };
const NOTES: ProjectView = { kind: 'chat', id: 'notes', name: 'Vinyl notes', node: {} };

let workspace: FakeWorkspace;
let page: Mounted;

afterEach(async () => {
    await page.unmount();
    workspace.close();
});

function mainNodeIds(): string[] {
    const main = useDocument
        .getState()
        .exportViews()
        .find((view) => view.id === MAIN.id);

    return main?.kind === 'canvas' ? main.nodes.map((node) => node.id) : [];
}

/* The chat and the canvas in two cells beside each other, with the sessions followed as the workspace does. */
async function openBeside(): Promise<{ machine: FakeMachine; stopLifecycle: () => void }> {
    const machine = new FakeMachine();
    workspace = await openFakeWorkspace(
        machine,
        { views: [MAIN, NOTES] },
        {
            activeViewId: NOTES.id,
            views: {},
            layout: {
                columns: [
                    { cells: [{ viewId: NOTES.id, size: 1 }], size: 1 },
                    { cells: [{ viewId: MAIN.id, size: 1 }], size: 1 }
                ],
                focus: { column: 0, cell: 0 }
            }
        }
    );
    page = mount();
    await page.renderApp();
    await until(() => page.host.querySelector(`[data-sidebar-row="view:${NOTES.id}"]`) !== null);

    return { machine, stopLifecycle: startSessionLifecycle() };
}

test('the first action of a window that starts in a project runs in the turn it is asked', async () => {
    workspace = await openFakeWorkspace(new FakeMachine(), { views: [MAIN, NOTES] }, { activeViewId: NOTES.id, views: {} });
    page = mount();
    await page.renderApp();
    await until(() => page.host.querySelector(`[data-sidebar-row="view:${NOTES.id}"]`) !== null);
    await openContextMenu(page.host.querySelector(`[data-sidebar-row="view:${NOTES.id}"]`)!);

    const show = menuItemNamed('Show on canvas');

    expect(show).not.toBeNull();

    // No turn waited between the click and the look: the canvas is in front and the chat is on it.
    await act(async () => {
        show?.click();
        expect(useDocument.getState().activeViewId).toBe(MAIN.id);
        expect(mainNodeIds()).toContain(NOTES.id);
    });
});

test('a chat shown on a canvas that is on screen beside it keeps running on the machine', async () => {
    const { machine, stopLifecycle } = await openBeside();

    await act(async () => {
        useDocument.getState().putOnCanvas(NOTES.id, MAIN.id);
    });
    stopLifecycle();

    expect(mainNodeIds()).toContain(NOTES.id);
    expect(machine.requests('chat.kill')).toEqual([]);
});

test('a chat that stands in no view for a moment of one change keeps running on the machine', async () => {
    const { machine, stopLifecycle } = await openBeside();

    // The order `putOnCanvas` had before: the chat's view goes first, and the canvas takes the node after.
    await act(async () => {
        const views = useDocument.getState().views;
        useDocument.setState({ views: views.filter((view) => view.id !== NOTES.id) });
        useDocument.setState({ views });
        useDocument.getState().putOnCanvas(NOTES.id, MAIN.id);
    });
    stopLifecycle();

    expect(mainNodeIds()).toContain(NOTES.id);
    expect(machine.requests('chat.kill')).toEqual([]);
});

test('a chat whose node a person closes is still ended on the machine', async () => {
    const machine = new FakeMachine();
    workspace = await openFakeWorkspace(machine, { views: [MAIN, NOTES] }, { activeViewId: MAIN.id, views: {} });
    page = mount();
    await page.renderApp();
    await until(() => page.host.querySelector(`[data-sidebar-row="view:${NOTES.id}"]`) !== null);
    const stopLifecycle = startSessionLifecycle();

    await act(async () => {
        useDocument.getState().putOnCanvas(NOTES.id, MAIN.id);
    });
    await act(async () => {
        focusedCanvas().getState().select([NOTES.id]);
        focusedCanvas().getState().deleteSelected();
    });
    stopLifecycle();

    expect(mainNodeIds()).not.toContain(NOTES.id);
    expect(machine.requests('chat.kill')).toEqual([{ chatId: NOTES.id }]);
});
