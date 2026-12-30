import { expect, test } from 'bun:test';
import type { DockMenu } from '@ruimte/desktop-bridge';
import { act } from 'react';
import { mount, until } from '../../testing/dom';
import { installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace } from '../../testing/fake-workspace';
import { projectSummary } from '../../testing/project-fixtures';

const BOREALIS = { ...projectSummary('project-borealis', 'Borealis', '/work/borealis'), lastOpenedAt: 5 };

test('the Dock menu lists the last used projects first with their machine, and opens the one picked there', async () => {
    const machine = new FakeMachine();
    const sent: DockMenu[] = [];
    let pick: (key: string) => void = () => undefined;

    installDesktop({
        setDockMenu: (menu) => void sent.push(menu),
        onDockProject: (listener) => {
            pick = listener;

            return () => undefined;
        }
    });

    const workspace = await openFakeWorkspace(machine, { views: [] }, { activeViewId: null, views: {} });
    const page = mount();

    try {
        await page.renderApp();

        await act(async () => {
            machine.emit('project.summary', { summary: BOREALIS });
            machine.emit('project.summary', { summary: { ...projectSummary('project-gone', 'Gone', '/work/gone'), available: false } });
        });

        expect(sent.at(-1)).toEqual({
            projects: [
                { key: 'fake-machine:project-borealis', label: 'Borealis (Fake machine)' },
                { key: 'fake-machine:project-atlas', label: 'Atlas (Fake machine)' }
            ],
            newWindow: 'New Window'
        });

        await act(async () => pick('fake-machine:project-borealis'));
        await until(() => machine.requests('project.open').length === 2);
        expect(machine.requests('project.open').at(-1)).toMatchObject({ projectId: 'project-borealis' });
    } finally {
        await page.unmount();
        workspace.close();
        removeDesktop();
    }
});
