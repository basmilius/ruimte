import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { startShowViewWatch } from '@/project/show-view-watch';
import { useDocument } from '@/state/document';
import { useSettings } from '@/state/settings';
import { useToasts } from '@/state/toasts';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, everything } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas } from '../../testing/project-fixtures';

const previousFollow = useSettings.getState().agentsShowViews;

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let stopWatch: () => void;

async function agentOpens(viewId: string): Promise<void> {
    await act(async () => machine.emit('project.showView', { projectId: 'project-atlas', viewId, by: 'term-1' }));
}

beforeEach(async () => {
    localStorage.clear();
    useToasts.setState({ toasts: [] });
    machine = new FakeMachine();
    workspace = await openFakeWorkspace(machine, { views: [emptyCanvas(), emptyCanvas('board', 'Board')] }, { activeViewId: 'main', views: {} });
    stopWatch = startShowViewWatch();
    page = mount();
    await page.renderApp();
});

afterEach(async () => {
    await page.unmount();
    stopWatch();
    workspace.close();
    useToasts.setState({ toasts: [] });
    useSettings.setState({ agentsShowViews: previousFollow });
});

describe('a view an agent opens', () => {
    test('with switching on, the window shows it and a toast leads back', async () => {
        useSettings.setState({ agentsShowViews: true });
        await agentOpens('board');
        await until(() => everything().includes('An agent showed Board where you were working'));
        expect(useDocument.getState().activeViewId).toBe('board');

        await clickOn(buttonWithText('Back'));

        expect(useDocument.getState().activeViewId).toBe('main');
        expect(everything().includes('An agent showed Board where you were working')).toBe(false);
    });

    test('with switching off, nothing moves and the toast offers to go there', async () => {
        useSettings.setState({ agentsShowViews: false });
        await agentOpens('board');
        await until(() => everything().includes('An agent asked you to look at Board'));
        expect(useDocument.getState().activeViewId).toBe('main');

        await clickOn(buttonWithText('Go there'));

        expect(useDocument.getState().activeViewId).toBe('board');
        expect(everything().includes('An agent asked you to look at Board')).toBe(false);
    });
});
