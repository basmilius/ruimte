import { afterEach, describe, expect, test } from 'bun:test';
import type { ProjectLocal, ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { useComputer } from '@/computer/computer';
import { mount, until, type Mounted } from '../../testing/dom';
import { installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas } from '../../testing/project-fixtures';

const MAIN = emptyCanvas();
const OTHER = emptyCanvas('other', 'Other');

let workspace: FakeWorkspace;
let page: Mounted;

async function open(layout?: ProjectLocal['layout']): Promise<void> {
    localStorage.clear();
    installDesktop();
    workspace = await openFakeWorkspace(new FakeMachine(), { views: [MAIN, OTHER] }, { activeViewId: MAIN.id, views: {}, layout });
    page = mount();
    await page.renderApp();
    await until(() => page.host.querySelector('[data-cell-bar]') !== null);
}

function topRow(): HTMLElement | null {
    return page.host.querySelector<HTMLElement>('header.workspace-toolbar');
}

afterEach(async () => {
    await page.unmount();
    workspace.close();
    removeDesktop();
});

describe('the shell', () => {
    test('gives the bar of the only cell to the top row, beside the project', async () => {
        await open();

        expect(topRow()?.querySelector('[data-cell-bar]')?.textContent).toContain('Main');
        expect(page.host.querySelector('[data-split-cell] [data-cell-bar]')).toBeNull();
    });

    test.each(['chat', 'terminal'] as const)('shows in the bar of a %s with no other control that its agent operates the machine', async (kind) => {
        const operated = { kind, id: 'operated', name: 'Operated', node: {} } as ProjectView;
        const indicator = (): Element | null => page.host.querySelector('[data-cell-bar] button[aria-label*="operat" i]');
        workspace = await openFakeWorkspace(new FakeMachine(), { views: [operated] }, { activeViewId: operated.id, views: {} });
        page = mount();
        await page.renderApp();
        await until(() => page.host.querySelector('[data-cell-bar]') !== null);
        expect(indicator()).toBeNull();

        const session = { mode: 'running', nodeId: operated.id } as const;
        await act(async () =>
            useComputer
                .getState()
                .setStatus('fake-machine', { enabled: true, present: true, running: true, accessibility: true, screenRecording: true, session })
        );

        expect(indicator()).not.toBeNull();
        await act(async () => useComputer.getState().forget('fake-machine'));
        expect(indicator()).toBeNull();
    });

    test('leaves every cell of a split its own bar', async () => {
        await open({
            columns: [
                { size: 0.5, cells: [{ viewId: MAIN.id, size: 1 }] },
                { size: 0.5, cells: [{ viewId: OTHER.id, size: 1 }] }
            ],
            focus: { column: 0, cell: 0 }
        });

        expect(topRow()?.querySelector('[data-cell-bar]')).toBeNull();
        expect(page.host.querySelectorAll('[data-split-cell] [data-cell-bar]')).toHaveLength(2);
    });
});
