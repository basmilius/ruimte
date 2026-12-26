import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { agentFolderAsk } from '@/project/agent-asks';
import { startAgentProjectWatch } from '@/project/agent-project-watch';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, everything } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas } from '../../testing/project-fixtures';

const ASKED = 'An agent asks to open /work/fresh as a project. It opens in this window.';

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let stopWatch: () => void;

function agentAsks(fromProjectId = 'project-atlas'): void {
    act(() => machine.emit('project.askOpen', { folder: '/work/fresh', fromProjectId, by: 'term-1' }));
}

beforeEach(async () => {
    localStorage.clear();
    machine = new FakeMachine();
    workspace = await openFakeWorkspace(machine, { views: [emptyCanvas()] }, { activeViewId: 'main', views: {} });
    stopWatch = startAgentProjectWatch();
    page = mount();
    await page.renderApp();
});

afterEach(async () => {
    await page.unmount();
    stopWatch();
    workspace.close();
    agentFolderAsk.set(null);
});

describe('a folder an agent asks to open as a project', () => {
    test('opens as the person opens a folder once they confirm', async () => {
        agentAsks();
        await until(() => everything().includes(ASKED));

        expect(machine.requests('project.open').filter((payload) => payload.folder !== undefined)).toEqual([]);

        await clickOn(buttonWithText('Open'));

        await until(() => machine.requests('project.open').some((payload) => payload.folder === '/work/fresh'));
        expect(everything().includes(ASKED)).toBe(false);
    });

    test('opens nothing when the person cancels', async () => {
        agentAsks();
        await until(() => everything().includes(ASKED));

        await clickOn(buttonWithText('Cancel'));

        expect(everything().includes(ASKED)).toBe(false);
        expect(machine.requests('project.open').filter((payload) => payload.folder !== undefined)).toEqual([]);
    });

    test('asks nothing in a window on another project', async () => {
        agentAsks('project-other');

        expect(agentFolderAsk.get()).toBeNull();
        expect(everything().includes(ASKED)).toBe(false);
    });
});
