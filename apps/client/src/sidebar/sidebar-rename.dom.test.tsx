import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ProjectCanvasView, ProjectNode, ProjectSummary, ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { SIDEBAR_ORDER_STORAGE_KEY, SIDEBAR_SEPARATORS_STORAGE_KEY, useSidebarProjects } from '@/project/sidebar-projects';
import { focusedCanvas } from '@/state/canvas';
import { useSettings } from '@/state/settings';
import { useUi } from '@/state/ui';
import { clickOn, mount, pressKey, until, type Mounted } from '../../testing/dom';
import { menuItem } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const BOREALIS: ProjectSummary = {
    projectId: 'project-borealis',
    name: 'Borealis',
    color: '#000',
    folder: '/work/borealis',
    lastOpenedAt: 0,
    closedAt: null,
    available: true,
    icon: { kind: 'initial', value: 'B' },
    nameSource: 'chosen'
};

const HEADING = {
    kind: 'subheader',
    id: 'agents',
    name: 'Agents'
} as unknown as ProjectView;
const PLAN: ProjectNode = {
    id: 'plan',
    kind: 'terminal',
    title: 'Shell here',
    x: 0,
    y: 0,
    w: 560,
    h: 360
};
const MAIN: ProjectCanvasView = {
    kind: 'canvas',
    id: 'main',
    name: 'Main',
    nodes: [PLAN],
    texts: [],
    edges: [],
    layouts: []
};

const previousScope = useSettings.getState().sidebarScope;

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

async function rightClick(target: HTMLElement): Promise<void> {
    await act(async () => {
        target.focus();
        target.dispatchEvent(
            new MouseEvent('contextmenu', {
                bubbles: true,
                cancelable: true,
                clientX: 10,
                clientY: 10,
                button: 2
            })
        );
    });
}

/* A few turns of the event loop, no wall-clock wait, so whatever the closing menu does with the focus has happened. */
async function settle(): Promise<void> {
    for (let turn = 0; turn < 10; turn++) {
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
    }
}

/*
 * A menu a person opened and closed before, from another row. Base UI keeps the element that had the
 * focus before any popup opened in one list for the page, and returns the focus there when a closing
 * menu finds its own trigger gone.
 */
async function anEarlierMenu(): Promise<void> {
    const project = page.host.querySelector<HTMLElement>('[data-sidebar-row^="project:"]')!;
    await rightClick(project);
    await until(() => document.querySelector('[role="menu"]') !== null);
    await settle();
    await pressKey(document.activeElement ?? document.body, 'Escape');
    await until(() => document.querySelector('[role="menu"]') === null);
    await settle();
}

function separator(): HTMLElement | null {
    return page.host.querySelector<HTMLElement>('[data-sidebar-row^="separator:"]');
}

function separatorField(): HTMLInputElement | null {
    return page.host.querySelector<HTMLInputElement>('input[placeholder="Label (optional)"]');
}

async function withSeparator(label: string): Promise<void> {
    const id = 'kept';
    await act(async () => {
        useSidebarProjects.setState((state) => ({
            separators: [{ id, label, folded: false }],
            order: [...state.order, `separator:${id}`]
        }));
    });
    await until(() => separator() !== null);
}

beforeEach(async () => {
    localStorage.removeItem(SIDEBAR_ORDER_STORAGE_KEY);
    localStorage.removeItem(SIDEBAR_SEPARATORS_STORAGE_KEY);
    useSidebarProjects.setState({
        order: [],
        collapsed: [],
        separators: [],
        renamingSeparatorId: null,
        newViewFor: null
    });
    machine = new FakeMachine();
    workspace = await openFakeWorkspace(machine, { views: [HEADING, MAIN] }, { activeViewId: MAIN.id, views: {} });
    machine.emit('project.summary', { summary: BOREALIS } as never);
    useSettings.setState({ sidebarScope: 'all-open' });
    page = mount();
    await page.renderApp();
    await until(() => page.host.querySelectorAll('[data-sidebar-row^="project:"]').length === 2);
    await until(() => useSidebarProjects.getState().order.length === 2);
});

afterEach(async () => {
    await page.unmount();
    useSettings.setState({ sidebarScope: previousScope });
    useUi.getState().setSidebarExpanded(null);
    workspace.close();
    localStorage.removeItem(SIDEBAR_ORDER_STORAGE_KEY);
    localStorage.removeItem(SIDEBAR_SEPARATORS_STORAGE_KEY);
});

describe('renaming a separator between projects', () => {
    // After an earlier menu is where the focus came back and closed the field; the plain path is the same press without it.
    test('Rename in the menu, after an earlier menu, opens its field and keeps it open', async () => {
        await withSeparator('Clients');
        await anEarlierMenu();
        await rightClick(separator()!);
        await until(() => menuItem('Rename') !== null);
        await settle();
        const renaming: (string | null)[] = [];
        const stop = useSidebarProjects.subscribe((state) => {
            renaming.push(state.renamingSeparatorId);
        });
        await clickOn(menuItem('Rename'));
        await settle();
        stop();
        // Opened once and never closed again by a focus the menu gave back.
        expect([...new Set(renaming)]).toEqual(['kept']);
        expect(separatorField()).not.toBeNull();
        expect(document.activeElement).toBe(separatorField());
    });

    test('Escape in the menu still gives the keyboard back to the separator', async () => {
        await withSeparator('Clients');
        await anEarlierMenu();
        await rightClick(separator()!);
        await until(() => menuItem('Rename') !== null);
        await settle();
        await pressKey(document.activeElement ?? document.body, 'Escape');
        await until(() => document.querySelector('[role="menu"]') === null);
        await settle();
        expect(document.activeElement).toBe(separator());
        expect(separatorField()).toBeNull();
    });

    test('a double click on a bare line opens the field and keeps it open', async () => {
        await withSeparator('');
        await act(async () => {
            separator()!.focus();
            separator()!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
        });
        await settle();
        expect(separatorField()).not.toBeNull();
        expect(document.activeElement).toBe(separatorField());
    });
});

describe('leaving a rename field', () => {
    const row = (): HTMLElement | null => page.host.querySelector<HTMLElement>(`[data-sidebar-row$=":node:${MAIN.id}:${PLAN.id}"]`);
    const field = (): HTMLInputElement | null => page.host.querySelector<HTMLInputElement>('aside input');
    const node = () => focusedCanvas().getState().nodes[PLAN.id]!;

    async function renameNode(): Promise<void> {
        await act(async () => useUi.getState().setSidebarExpanded([MAIN.id]));
        await until(() => row() !== null);
        await pressKey(row()!, 'F2');
        await until(() => field() !== null);
    }

    test('Escape keeps the name and leaves it to whoever named it', async () => {
        await renameNode();
        field()!.value = 'Typed';
        await pressKey(field()!, 'Escape');
        await until(() => field() === null);
        expect(node().title).toBe(PLAN.title);
        expect(node().titleSource).toBeUndefined();
    });

    test('clicking away from an unchanged field does the same', async () => {
        await renameNode();
        await act(async () => field()!.blur());
        await until(() => field() === null);
        expect(node().titleSource).toBeUndefined();
    });

    test.each(['a click away', 'Escape'])('a title that arrives while the field is open survives %s', async (way) => {
        await renameNode();
        await act(async () => focusedCanvas().getState().renameNode(PLAN.id, 'Automatic title', null));
        await (way === 'Escape' ? pressKey(field()!, 'Escape') : act(async () => field()!.blur()));
        await until(() => field() === null);
        expect(node().title).toBe('Automatic title');
        expect(node().titleSource).toBeUndefined();
    });

    test('Enter and Escape that belong to an input method leave the field open', async () => {
        await renameNode();
        await pressKey(field()!, 'Enter', { isComposing: true });
        await pressKey(field()!, 'Escape', { isComposing: true });
        await settle();
        expect(field()).not.toBeNull();
    });

    test('an unchanged separator keeps its label', async () => {
        await withSeparator('Clients');
        await pressKey(separator()!, 'F2');
        await until(() => separatorField() !== null);
        await pressKey(separatorField()!, 'Escape');
        await until(() => separatorField() === null);
        expect(useSidebarProjects.getState().separators[0]?.label).toBe('Clients');
    });
});

describe('renaming other sidebar rows from their menu', () => {
    test('Rename in the menu of a heading, after an earlier menu, opens its field and keeps it open', async () => {
        const heading = (): HTMLElement | null => page.host.querySelector<HTMLElement>(`[data-sidebar-row$=":view:${HEADING.id}"]`);
        await until(() => heading() !== null);
        await anEarlierMenu();
        await rightClick(heading()!);
        await until(() => menuItem('Rename') !== null);
        await settle();
        await clickOn(menuItem('Rename'));
        await settle();
        const field = page.host.querySelector<HTMLInputElement>('aside input');
        expect(field).not.toBeNull();
        expect(document.activeElement).toBe(field);
    });

    test('Rename in the menu of a node row, after an earlier menu, opens its field and keeps it open', async () => {
        const row = (): HTMLElement | null => page.host.querySelector<HTMLElement>(`[data-sidebar-row$=":node:${MAIN.id}:${PLAN.id}"]`);
        // Set outright, since what another test left open would otherwise decide whether the canvas shows its nodes.
        await act(async () => useUi.getState().setSidebarExpanded([MAIN.id]));
        await until(() => row() !== null);
        await anEarlierMenu();
        await rightClick(row()!);
        await until(() => menuItem('Rename') !== null);
        await settle();
        await clickOn(menuItem('Rename'));
        await settle();
        const field = page.host.querySelector<HTMLInputElement>('aside input');
        expect(field).not.toBeNull();
        expect(document.activeElement).toBe(field);
    });
});
