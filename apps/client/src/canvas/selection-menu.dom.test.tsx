import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { isApplePlatform } from '@adecore/ui';
import type { ProjectCanvasView, ProjectEdge, ProjectNode, ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { deleteViewAction } from '@/action-port/person-actions';
import { moveToDialog } from '@/canvas/move-to';
import { defaultCanvases } from '@/state/canvas';
import { useDocument } from '@/state/document';
import { useToasts } from '@/state/toasts';
import { provideViewHomes } from '@/state/view-homes';
import { windowWorkspace } from '@/workspace/window';
import { menuItem, openCanvasPage, openContextMenu, type CanvasPage } from '../../testing/canvas-page';
import { chatInfoOf } from '../../testing/chat-info';
import { clickOn, openSubmenu, pressKey, until } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { fakeProvider } from '../../testing/fake-provider';

const CLAUDE = fakeProvider('claude', 'Claude Code', { version: '2.1.0' });

function note(id: string, x: number): ProjectNode {
    return { id, kind: 'note', title: `Note ${id}`, x, y: 0, w: 240, h: 160, body: id } as ProjectNode;
}

const CHAT: ProjectNode = { id: 'chat', kind: 'chat', title: 'Agent', provider: 'claude', x: 0, y: 400, w: 480, h: 520 } as ProjectNode;
const GROUP: ProjectNode = { id: 'group', kind: 'group', title: 'Release', x: 1200, y: 0, w: 400, h: 300, memberIds: [], membersListed: true } as ProjectNode;
const LINE_TO_CHAT: ProjectEdge = { id: 'edge-1', from: 'a', to: 'chat' };

const MAIN: ProjectCanvasView = {
    kind: 'canvas',
    id: 'main',
    name: 'Main',
    nodes: [note('a', 0), note('b', 300), note('c', 600), CHAT, GROUP],
    texts: [],
    edges: [],
    layouts: []
};
const OTHER: ProjectCanvasView = { kind: 'canvas', id: 'other', name: 'Other', nodes: [note('o', 0)], texts: [], edges: [], layouts: [] };
const HIDDEN: ProjectCanvasView = { ...OTHER, id: 'hidden', name: 'Hidden', nodes: [], hidden: true } as ProjectCanvasView;

let machine: FakeMachine;
let canvas: CanvasPage;

async function open(views: ProjectCanvasView[] = [MAIN, OTHER, HIDDEN]): Promise<void> {
    canvas = await openCanvasPage(machine, views, 'a');
}

function mainCanvas() {
    return defaultCanvases.peek('main')!.getState();
}

async function select(ids: string[]): Promise<void> {
    await act(async () => mainCanvas().select(ids));
}

function frameOf(id: string): HTMLElement {
    return canvas.page.host.querySelector(`[data-node-id="${id}"]`)!;
}

function viewOf(id: string): ProjectView | undefined {
    return useDocument.getState().views.find((view) => view.id === id);
}

function idsOn(viewId: string): string[] {
    const view = viewOf(viewId);
    return view?.kind === 'canvas' ? view.nodes.map((node) => node.id) : [];
}

function savedIdsOn(viewId: string): string[] {
    const view = machine
        .requests('project.save')
        .at(-1)
        ?.content.views.find((candidate) => candidate.id === viewId);
    return view?.kind === 'canvas' ? (view.nodes ?? []).map((node) => node.id) : [];
}

function toast(title: string) {
    return useToasts.getState().toasts.find((each) => each.title === title);
}

function button(text: string): HTMLElement | null {
    return ([...document.querySelectorAll('button')] as HTMLElement[]).find((each) => each.textContent?.trim() === text) ?? null;
}

function dialog(): HTMLElement | null {
    return document.querySelector('[role="dialog"]');
}

async function undoKey(): Promise<void> {
    const apple = isApplePlatform();
    await pressKey(document.body, 'z', { metaKey: apple, ctrlKey: !apple });
}

async function redoKey(): Promise<void> {
    const apple = isApplePlatform();
    await pressKey(document.body, 'z', { metaKey: apple, ctrlKey: !apple, shiftKey: true });
}

async function flush(): Promise<void> {
    await act(async () => windowWorkspace()!.connection.projects.flush());
}

beforeEach(() => {
    machine = new FakeMachine();
    machine.answer('provider.list', () => ({ providers: [CLAUDE] }));
    machine.answer('chat.attach', ({ chatId }) => ({ info: chatInfoOf(chatId), items: [], seq: 0 }) as never);
});

afterEach(async () => {
    await canvas.close();
    moveToDialog.close();
    useToasts.setState({ toasts: [] });
});

describe('Move to in the menus of a canvas', () => {
    test('a right-click on a selected node offers the whole selection, with its count', async () => {
        await open();
        await select(['a', 'b', 'chat']);
        await openContextMenu(frameOf('b'));
        expect(menuItem('Move 3 items to')).not.toBeNull();
    });

    test('a right-click on a node outside the selection offers that node alone', async () => {
        await open();
        await select(['a', 'b']);
        await openContextMenu(frameOf('c'));
        expect(menuItem('Move to')).not.toBeNull();
        expect(menuItem('items to')).toBeNull();
    });

    test('the background offers the selection, and nothing without one', async () => {
        await open();
        const surface = canvas.page.host.querySelector('[data-canvas-surface]')!;
        await openContextMenu(surface);
        expect(menuItem('Move to')).toBeNull();
        await pressKey(document.activeElement ?? document.body, 'Escape');

        await select(['a', 'b']);
        await openContextMenu(surface, { x: 900, y: 900 });
        expect(menuItem('Move 2 items to')).not.toBeNull();
    });

    test('lists New canvas first, then the other canvases without the source and without hidden ones', async () => {
        await open();
        await select(['a', 'b']);
        await openContextMenu(frameOf('a'));
        await openSubmenu('Move 2 items to');
        const menus = document.querySelectorAll('[role="menu"]');
        const rows = [...menus[menus.length - 1]!.querySelectorAll('[role="menuitem"]')].map((row) => row.textContent?.trim());
        expect(rows).toEqual(['New canvas…', 'Other']);
    });
});

describe('a new canvas for a move', () => {
    test('asks for a name, starting from the title of a group picked alone; Escape makes nothing', async () => {
        await open();
        await select(['group']);
        await openContextMenu(frameOf('group'));
        await openSubmenu('Move to');
        await clickOn(menuItem('New canvas…'));
        await until(() => dialog() !== null);
        const field = dialog()!.querySelector('input')!;
        expect(field.value).toBe('Release');

        const views = useDocument.getState().views.length;
        await pressKey(dialog()!, 'Escape');
        await until(() => dialog() === null);
        expect(useDocument.getState().views.length).toBe(views);
        expect(machine.requests('project.save')).toHaveLength(0);
    });

    // Waits on the canvas.moveToView handler (TC-4).
    test('Enter moves the pick to a canvas made in the same save', async () => {
        await open();
        await select(['a', 'b']);
        await openContextMenu(frameOf('a'));
        await openSubmenu('Move 2 items to');
        await clickOn(menuItem('New canvas…'));
        await until(() => dialog() !== null);
        const field = dialog()!.querySelector('input')!;
        await act(async () => {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
            setter.call(field, 'Split');
            field.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await pressKey(field, 'Enter');
        await until(() => dialog() === null);
        const made = useDocument.getState().views.find((view) => view.name === 'Split');
        expect(made).toBeDefined();
        expect(idsOn(made!.id)).toEqual(['a', 'b']);
        expect(idsOn('main')).not.toContain('a');
        await flush();
        expect(savedIdsOn(made!.id)).toEqual(['a', 'b']);
    });

    test('Enter shows a line drawn while the name was typed, and moves only once that was read', async () => {
        await open();
        await select(['a']);
        await openContextMenu(frameOf('a'));
        await openSubmenu('Move to');
        await clickOn(menuItem('New canvas…'));
        await until(() => dialog() !== null);
        expect(dialog()!.textContent).not.toContain('no longer reads');
        await act(async () => mainCanvas().addEdge('a', 'chat'));

        await pressKey(dialog()!.querySelector('input')!, 'Enter');
        await until(() => dialog()?.textContent?.includes('the agent no longer reads the node at the other end') === true);
        expect(idsOn('main')).toContain('a');
        expect(machine.requests('project.save').every((save) => save.content.views.length === 3)).toBe(true);

        await pressKey(dialog()!.querySelector('input')!, 'Enter');
        await until(() => dialog() === null);
        expect(idsOn('main')).not.toContain('a');
    });
});

describe('a design that moves between a private and a shared canvas', () => {
    test('the question names the folder it leaves and the one it goes to', async () => {
        const design = { id: 'd', kind: 'design', title: 'Pricing', x: 0, y: 800, w: 480, h: 640, provider: 'claude', path: 'pricing' } as ProjectNode;
        await open([{ ...MAIN, nodes: [...MAIN.nodes, design] }, OTHER]);
        await act(async () => useDocument.getState().setShared('other', true));
        await select(['d']);
        await openContextMenu(frameOf('d'));
        await openSubmenu('Move to');
        await clickOn(menuItem('Other'));
        await until(() => dialog() !== null);
        expect(dialog()!.textContent).toContain('The canvas is shared');
        expect(dialog()!.textContent).toContain('The folder of the design "Pricing" moves from .ruimte/private/designs/pricing to .ruimte/designs/pricing.');
    });
});

// Everything below waits on the canvas.moveToView handler (TC-3, TC-4).
describe('moving to a canvas the project has', () => {
    test('saves the pick on the target in one change, ending no session, and stays on the source', async () => {
        await open();
        await select(['a', 'chat']);
        await openContextMenu(frameOf('a'));
        await openSubmenu('Move 2 items to');
        await clickOn(menuItem('Other'));
        await until(() => toast('Moved 2 items to "Other"') !== undefined);

        expect(useDocument.getState().activeViewId).toBe('main');
        expect(idsOn('other')).toEqual(['o', 'a', 'chat']);
        expect(idsOn('main')).toEqual(['b', 'c', 'group']);
        await flush();
        expect(savedIdsOn('other')).toEqual(['o', 'a', 'chat']);
        expect(savedIdsOn('main')).toEqual(['b', 'c', 'group']);
        expect(machine.requests('session.kill')).toHaveLength(0);
        expect(machine.requests('chat.kill')).toHaveLength(0);
    });

    test('asks before a line to what stays is dropped, and Cancel changes nothing', async () => {
        await open([{ ...MAIN, edges: [LINE_TO_CHAT] }, OTHER]);
        await select(['a']);
        await openContextMenu(frameOf('a'));
        await openSubmenu('Move to');
        await clickOn(menuItem('Other'));
        await until(() => dialog() !== null);
        expect(dialog()!.textContent).toContain('the agent no longer reads the node at the other end');

        await clickOn(button('Cancel'));
        await until(() => dialog() === null);
        expect(idsOn('main')).toContain('a');
        expect(idsOn('other')).toEqual(['o']);
    });

    test('Undo in the toast puts everything back, the line included', async () => {
        await open([{ ...MAIN, edges: [LINE_TO_CHAT] }, OTHER]);
        await select(['a']);
        await openContextMenu(frameOf('a'));
        await openSubmenu('Move to');
        await clickOn(menuItem('Other'));
        await until(() => dialog() !== null);
        await clickOn(button('Move'));
        await until(() => toast('Moved 1 item to "Other"') !== undefined);
        expect(idsOn('other')).toContain('a');

        await clickOn(button('Undo'));
        await until(() => idsOn('main').includes('a'));
        expect(idsOn('other')).toEqual(['o']);
        const main = viewOf('main');
        expect(main?.kind === 'canvas' && main.edges.map((edge) => edge.id)).toEqual(['edge-1']);
    });

    test('Open canvas shows the target with what moved selected', async () => {
        await open();
        await select(['a', 'b']);
        await openContextMenu(frameOf('a'));
        await openSubmenu('Move 2 items to');
        await clickOn(menuItem('Other'));
        await until(() => toast('Moved 2 items to "Other"') !== undefined);

        await clickOn(button('Open canvas'));
        await until(() => useDocument.getState().activeViewId === 'other');
        await until(() => defaultCanvases.peek('other')?.getState().selection.length === 2);
        expect(defaultCanvases.peek('other')!.getState().selection).toEqual(['a', 'b']);
    });

    test('Open canvas for a canvas another window has only brings that window to the front', async () => {
        await open();
        await select(['a']);
        await openContextMenu(frameOf('a'));
        await openSubmenu('Move to');
        await clickOn(menuItem('Other'));
        await until(() => toast('Moved 1 item to "Other"') !== undefined);
        const reached: string[] = [];
        provideViewHomes({ elsewhere: (viewId) => viewId === 'other', reach: (viewId) => reached.push(viewId) });
        const waits = spyOn(defaultCanvases, 'subscribeShape');
        try {
            await clickOn(button('Open canvas'));
            expect(reached).toEqual(['other']);
            expect(waits).not.toHaveBeenCalled();
            expect(useDocument.getState().activeViewId).toBe('main');
        } finally {
            waits.mockRestore();
            provideViewHomes(null);
        }
    });

    test('a refused save says why in a toast and leaves both canvases as they were', async () => {
        await open();
        machine.answer('project.save', () => {
            throw new Error('The project file is invalid');
        });
        await select(['a']);
        await openContextMenu(frameOf('a'));
        await openSubmenu('Move to');
        await clickOn(menuItem('Other'));
        await until(() => toast('Could not move to "Other"') !== undefined);
        expect(idsOn('main')).toContain('a');
        expect(idsOn('other')).toEqual(['o']);
    });
});

describe('the undo key after a move', () => {
    test('takes the move back as one step of the canvas, and its toast goes with it', async () => {
        await open();
        await select(['a']);
        await openContextMenu(frameOf('a'));
        await openSubmenu('Move to');
        await clickOn(menuItem('Other'));
        await until(() => toast('Moved 1 item to "Other"') !== undefined);

        await undoKey();
        await until(() => idsOn('main').includes('a'));
        expect(idsOn('other')).toEqual(['o']);
        // The way back is taken, so the toast no longer offers it a second time.
        await until(() => toast('Moved 1 item to "Other"') === undefined);
        await until(() => savedIdsOn('main').includes('a'));
        expect(savedIdsOn('other')).toEqual(['o']);
    });

    test('still takes the move back once its toast is gone, and the redo key makes it again', async () => {
        await open();
        await select(['a']);
        await openContextMenu(frameOf('a'));
        await openSubmenu('Move to');
        await clickOn(menuItem('Other'));
        await until(() => toast('Moved 1 item to "Other"') !== undefined);
        await act(async () => useToasts.setState({ toasts: [] }));

        await undoKey();
        await until(() => idsOn('main').includes('a'));
        expect(idsOn('other')).toEqual(['o']);

        await redoKey();
        await until(() => idsOn('other').includes('a'));
        expect(idsOn('main')).not.toContain('a');
        await until(() => savedIdsOn('other').includes('a'));
        expect(savedIdsOn('main')).not.toContain('a');
        expect(machine.requests('session.kill')).toEqual([]);
        expect(machine.requests('chat.kill')).toEqual([]);
    });

    test('says why when the move can no longer be taken back, and leaves it', async () => {
        await open([MAIN, OTHER]);
        await select(['a']);
        await openContextMenu(frameOf('a'));
        await openSubmenu('Move to');
        await clickOn(menuItem('Other'));
        await until(() => toast('Moved 1 item to "Other"') !== undefined);
        // The moved note is deleted on its new canvas, which is in no cell.
        await act(async () => {
            const state = useDocument.getState();
            useDocument.setState({
                views: state.views.map((view) =>
                    view.id === 'other' && view.kind === 'canvas' ? { ...view, nodes: view.nodes.filter((node) => node.id !== 'a') } : view
                ),
                edits: state.edits + 1
            });
        });

        await undoKey();
        await until(() => toast('Could not undo the move') !== undefined);
        expect(idsOn('main')).not.toContain('a');
        expect(mainCanvas().past.some((step) => step.crossMove !== undefined)).toBe(false);
    });

    test('brings a deleted view back first, as before, and the move after it', async () => {
        await open([MAIN, OTHER, { ...OTHER, id: 'spare', name: 'Spare', nodes: [] }]);
        await select(['a']);
        await openContextMenu(frameOf('a'));
        await openSubmenu('Move to');
        await clickOn(menuItem('Other'));
        await until(() => toast('Moved 1 item to "Other"') !== undefined);
        await act(async () => deleteViewAction('spare'));
        await until(() => toast('Deleted view "Spare"') !== undefined);

        await undoKey();
        await until(() => viewOf('spare') !== undefined);
        expect(idsOn('other')).toContain('a');

        await undoKey();
        await until(() => idsOn('main').includes('a'));
    });
});
