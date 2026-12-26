import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { projectSettingsAsk } from '@/project/dialogs';
import { TransportError } from '@/transport-api/transport';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, tabNamed } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas } from '../../testing/project-fixtures';

const MAIN = emptyCanvas();

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

function pane(): string {
    return [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].map((dialog) => dialog.textContent ?? '').join('');
}

beforeEach(async () => {
    machine = new FakeMachine();
    machine.answer('project.folders', () => ({ folders: ['/work/shared'], suggestions: ['/work/design'] }));
    workspace = await openFakeWorkspace(machine, { views: [MAIN] } as never, { activeViewId: 'main', views: {} } as never);
    page = mount();
    await page.renderApp();
    await act(async () => projectSettingsAsk.set(true));
    await until(() => tabNamed('Repositories') !== null);
    await clickOn(tabNamed('Repositories'));
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
});

describe('the repositories of a project', () => {
    test('another client reads the added folders and the suggestions, without the buttons that change them', async () => {
        await until(() => pane().includes('/work/shared'));

        expect(pane()).toContain('/work/design');
        expect(pane()).toContain('Only the app on the machine itself can change this list.');
        expect(buttonWithText('Remove')).toBeNull();
        expect(buttonWithText('Add folder…')).toBeNull();
    });

    test('a list that could not be read says why, instead of reading as a project without repositories', async () => {
        await until(() => pane().includes('/work/shared'));
        machine.answer('project.folders', () => {
            throw new TransportError('timeout', 'The machine did not answer in time');
        });
        await clickOn(tabNamed('General'));
        await clickOn(tabNamed('Repositories'));

        await until(() => pane().includes('The machine did not answer in time'));
        expect(pane()).not.toContain('No repositories added.');
    });

    test('the list follows a change the machine announces', async () => {
        await until(() => pane().includes('/work/shared'));
        await act(async () => machine.emit('project.foldersChanged', { projectId: 'project-atlas', folders: ['/work/shared', '/work/docs'] }));

        await until(() => pane().includes('/work/docs'));
    });
});
