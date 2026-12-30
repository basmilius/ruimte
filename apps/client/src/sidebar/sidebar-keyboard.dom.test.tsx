import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { projectSidebarViews, type ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { useSettings } from '@/state/settings';
import { menuItem, openContextMenu } from '../../testing/canvas-page';
import { clickOn, mount, pressKey, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { projectSummary } from '../../testing/project-fixtures';
import { useSidebarProjects } from '../project/sidebar-projects';

// Opened later than the project on screen, so its heading comes first.
const background = { ...projectSummary('background', 'Background', '/work/background'), lastOpenedAt: 1 };
const views: ProjectView[] = [
    { kind: 'file', id: 'first-file', name: 'First file', path: 'first.txt' },
    { kind: 'file', id: 'second-file', name: 'Second file', path: 'second.txt' }
];
const previous = useSettings.getState().sidebarScope;
let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

function row(id: string): HTMLElement {
    return [...page.host.querySelectorAll<HTMLElement>('[data-sidebar-row]')].find((entry) => entry.dataset.sidebarRow?.endsWith(id))!;
}

beforeEach(async () => {
    useSidebarProjects.setState({ order: [], collapsed: [], separators: [], renamingSeparatorId: null, newViewFor: null });
    machine = new FakeMachine();
    workspace = await openFakeWorkspace(machine, { views }, { activeViewId: null, views: {} });
    machine.answer('project.sidebar', () => ({
        projects: [
            {
                summary: background,
                views: projectSidebarViews(
                    views.map((view) => ({ ...view, id: `background-${view.id}` })),
                    []
                )
            }
        ]
    }));
    machine.emit('project.summary', { summary: background });
    useSettings.setState({ sidebarScope: 'all-open' });
    page = mount();
    await page.renderApp();
    await until(() => row('view:background-first-file') !== undefined);
});

afterEach(async () => {
    await page?.unmount();
    workspace?.close();
    useSettings.setState({ sidebarScope: previous });
    useSidebarProjects.setState({ order: [], collapsed: [], separators: [], renamingSeparatorId: null, newViewFor: null });
});

test('focus and arrows share one tab stop across active and background project rows', async () => {
    const first = row('view:background-first-file');
    const second = row('view:background-second-file');
    await act(async () => first.focus());
    expect(first.tabIndex).toBe(0);
    await pressKey(first, 'ArrowDown');
    expect(document.activeElement).toBe(second);
    expect(first.tabIndex).toBe(-1);
    expect(second.tabIndex).toBe(0);
    await pressKey(second, 'ArrowUp');
    expect(document.activeElement).toBe(first);
    const active = row('view:first-file');
    await act(async () => active.focus());
    await pressKey(active, 'ArrowDown');
    expect(document.activeElement).toBe(row('view:second-file'));
    expect(page.host.querySelectorAll('[data-sidebar-row][tabindex="0"]')).toHaveLength(1);
});

test('a view of the project on screen offers a new tab beside the other projects too', async () => {
    await openContextMenu(row('view:first-file'));
    expect(menuItem('Open in new tab')).not.toBeNull();
    await clickOn(menuItem('Open in new tab'));
    await openContextMenu(row('view:background-first-file'));
    expect(menuItem('Open in new tab')).toBeNull();
});

test('a project heading keeps its fold keys and arrows skip its hidden rows', async () => {
    const heading = [...page.host.querySelectorAll<HTMLElement>('[data-sidebar-row^="project:"]')].find((entry) =>
        entry.getAttribute('aria-label')?.startsWith('Background')
    )!;
    await act(async () => heading.focus());
    await pressKey(heading, 'ArrowLeft');
    expect(heading.getAttribute('aria-expanded')).toBe('false');
    expect(row('view:background-first-file')).toBeUndefined();
    const visible = [...page.host.querySelectorAll<HTMLElement>('[data-sidebar-row]')];
    await pressKey(heading, 'ArrowDown');
    expect(document.activeElement).toBe(visible[visible.indexOf(heading) + 1]);
    await act(async () => heading.focus());
    await pressKey(heading, 'ArrowRight');
    expect(heading.getAttribute('aria-expanded')).toBe('true');
    await pressKey(heading, 'ArrowDown');
    expect(document.activeElement).toBe(row('view:background-first-file'));
});

test('arrows in a rename field stay in the field', async () => {
    await act(async () => {
        useSidebarProjects.setState((state) => ({
            separators: [{ id: 'navigation', label: 'Heading', folded: false }],
            order: [...state.order, 'separator:navigation']
        }));
    });
    const separator = row('separator:navigation');
    await act(async () => separator.focus());
    await pressKey(separator, 'F2');
    const field = page.host.querySelector<HTMLInputElement>('input[placeholder="Label (optional)"]')!;
    await until(() => document.activeElement === field);
    await pressKey(field, 'ArrowDown');
    expect(document.activeElement).toBe(field);
    await pressKey(field, 'ArrowUp');
    expect(document.activeElement).toBe(field);
    await pressKey(field, 'Escape');
});

test('deleting the row with the keyboard on it hands the keyboard to the row that takes its place', async () => {
    const first = row('project-atlas"]:view:first-file');
    await act(async () => first.focus());
    await openContextMenu(first);
    await clickOn(menuItem('Delete'));
    await until(() => row('project-atlas"]:view:first-file') === undefined);
    await until(() => document.activeElement === row('project-atlas"]:view:second-file'));
    expect(document.activeElement).toBe(row('project-atlas"]:view:second-file'));

    const last = row('project-atlas"]:view:second-file');
    await openContextMenu(last);
    await clickOn(menuItem('Delete'));
    await until(() => row('project-atlas"]:view:second-file') === undefined);
    await until(() => document.activeElement === row('new-view:["fake-machine","project-atlas"]'));
    expect(document.activeElement).toBe(row('new-view:["fake-machine","project-atlas"]'));
});

test('the keyboard moves without scrolling when its project closes, while an arrow scrolls to the row it reaches', async () => {
    const first = row('view:background-first-file');
    const second = row('view:background-second-file');
    const arrowFocus = spyOn(second, 'focus');
    await act(async () => first.focus());
    await pressKey(first, 'ArrowDown');
    expect(document.activeElement).toBe(second);
    expect(arrowFocus.mock.calls).toEqual([[]]);

    // The active project's heading takes the place of the closed project's rows.
    const heading = row('project:["fake-machine","project-atlas"]');
    const recoveryFocus = spyOn(heading, 'focus');
    machine.answer('project.sidebar', () => ({ projects: [] }));
    await act(async () => machine.emit('project.summary', { summary: { ...background, closedAt: 2 } }));
    await until(() => row('view:background-second-file') === undefined);
    await until(() => document.activeElement === heading);
    expect(recoveryFocus.mock.calls).toEqual([[{ preventScroll: true }]]);
});
