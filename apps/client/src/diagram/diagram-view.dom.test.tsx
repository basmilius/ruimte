import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { DiagramDocument, ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { contribute } from '@/state/extension-registry';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { menuItem } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const FLOW: ProjectView = { kind: 'diagram', id: 'diagram-flow', name: 'Flow' };
const EMPTY: DiagramDocument = { version: 1, rev: 2, meta: { title: 'Flow', direction: 'right' }, nodes: [], groups: [], edges: [] };
const EMPTY_HINT = 'Boxes and lines for architecture and flows.';

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

function labels(): string[] {
    return [...page.host.querySelectorAll('svg[role="img"] text')].map((text) => text.textContent ?? '');
}

function button(title: string): HTMLElement | null {
    return ([...page.host.querySelectorAll('button')] as HTMLElement[]).find((button) => button.textContent?.includes(title)) ?? null;
}

beforeEach(async () => {
    machine = new FakeMachine();
    machine.answer('diagram.open', () => ({ document: EMPTY }));
    machine.answer('diagram.save', ({ baseRev }) => ({ rev: baseRev + 1 }));
    workspace = await openFakeWorkspace(machine, { views: [FLOW] }, { activeViewId: FLOW.id, views: {} });
    page = mount();
    await page.renderApp();
    await until(() => machine.requests('diagram.open').length > 0 && page.host.textContent?.includes(EMPTY_HINT) === true);
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
});

describe('a diagram view', () => {
    test('opens the diagram it names and offers a start for an empty one', () => {
        expect(machine.requests('diagram.open')[0]).toEqual({ projectId: 'project-atlas', viewId: FLOW.id });
        expect(page.host.querySelector('svg[role="img"]')?.getAttribute('aria-label')).toBe('Flow');
        expect(button('Ask an agent')).not.toBeNull();
    });

    test('a diagram the machine announces is drawn in place of the empty one', async () => {
        await act(async () => {
            machine.emit('diagram.changed', {
                projectId: 'project-atlas',
                viewId: FLOW.id,
                document: { ...EMPTY, rev: 3, nodes: [{ id: 'only', label: 'From the agent' }] }
            });
        });
        await until(() => labels().includes('From the agent'));
        expect(page.host.textContent).not.toContain(EMPTY_HINT);
        expect(machine.requests('diagram.save')).toEqual([]);
    });
});

describe('what an extension adds to the export menu of a diagram', () => {
    const ran: unknown[] = [];
    let withdraw: (() => void)[] = [];

    beforeEach(async () => {
        ran.length = 0;
        await act(async () => {
            withdraw = [
                contribute('slotEntries', {
                    id: 'a/export',
                    kind: 'action',
                    title: 'Export to PDF',
                    slots: { exportMenu: true },
                    run: (context) => void ran.push((context as { target: unknown }).target)
                }),
                contribute('slotEntries', { id: 'a/rename', kind: 'action', title: 'Translate the view', slots: { viewMenu: true }, run: () => undefined })
            ];
        });
    });

    afterEach(async () => {
        await act(async () => withdraw.forEach((dispose) => dispose()));
    });

    async function openExportMenu(): Promise<void> {
        await clickOn(page.host.querySelector('button[aria-label="Export"]'));
        await until(() => menuItem('Save SVG') !== null);
    }

    test('stands there with the diagram as its target, and an item of the view menu does not', async () => {
        await act(async () => {
            machine.emit('diagram.changed', {
                projectId: 'project-atlas',
                viewId: FLOW.id,
                document: { ...EMPTY, rev: 3, nodes: [{ id: 'only', label: 'From the agent' }] }
            });
        });
        await until(() => labels().includes('From the agent'));
        await openExportMenu();

        expect(menuItem('Translate the view')).toBeNull();

        await clickOn(menuItem('Export to PDF'));
        expect(ran).toEqual([{ id: FLOW.id, kind: 'diagram' }]);
    });

    test('is not there for an empty diagram, and leaves no line behind', async () => {
        await openExportMenu();

        expect(menuItem('Export to PDF')).toBeNull();
        expect(document.querySelectorAll('[role="menu"] [role="separator"]')).toHaveLength(0);
    });
});
