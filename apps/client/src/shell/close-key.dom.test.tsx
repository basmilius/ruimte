import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { splitAction } from '@/action-port/person-actions';
import { cellCount } from '@/layout/split';
import { viewDialog } from '@/project/dialogs';
import { useDocument } from '@/state/document';
import { MOD, mount, pressKey, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { canvasOf } from '../../testing/project-fixtures';

let workspace: FakeWorkspace;
let page: Mounted;

function cells(): number {
    const { layout } = useDocument.getState();

    return layout === null ? 0 : cellCount(layout);
}

beforeEach(async () => {
    workspace = await openFakeWorkspace(new FakeMachine(), { views: [canvasOf('one'), canvasOf('two')] }, { activeViewId: 'one', views: {} });
    page = mount();
    await page.renderApp();
    await act(async () => splitAction('right'));
    await until(() => cells() === 2 && page.host.querySelector('aside') !== null);
});

afterEach(async () => {
    await act(async () => viewDialog.set(null));
    await page.unmount();
    workspace.close();
});

describe('the close key', () => {
    test('held down it closes nothing beyond the first press', async () => {
        await pressKey(document.body, 'w', { ...MOD, repeat: true });
        expect(cells()).toBe(2);

        await pressKey(document.body, 'w', MOD);
        await until(() => cells() === 1);
    });

    test('closes nothing behind an open dialog', async () => {
        await act(async () => viewDialog.set({ kind: 'settings', viewId: 'one' }));
        await until(() => document.querySelector('[role="dialog"] button') !== null);
        await pressKey(document.querySelector('[role="dialog"] button')!, 'w', MOD);
        expect(cells()).toBe(2);
        // A press that lost the focus to the page is still the dialog's.
        await pressKey(document.body, 'w', MOD);
        expect(cells()).toBe(2);
    });
});
