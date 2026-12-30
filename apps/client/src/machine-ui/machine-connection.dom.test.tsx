import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { act } from 'react';
import { projectSwitch } from '@/project/open';
import type { SwitchRun, SwitchTarget } from '@/project/project-switch';
import { setAuxWindowId } from '@/state/window-target';
import { windowWorkspace } from '@/workspace/window';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const MACHINE = 'fake-machine';

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

function screen(): HTMLElement | null {
    return (
        [...document.body.querySelectorAll<HTMLElement>('[role="status"]')].find(
            (status) => status.querySelector('img, svg') !== null && status.textContent?.includes('Try again') === true
        ) ?? null
    );
}

/* A switch whose steps fail at once: before the machine answered, or once it did. */
function failingRun(reason: string, answered: boolean): SwitchRun {
    return {
        steps: async ({ opening }) => {
            if (answered) {
                opening();
            }
            throw new Error(reason);
        },
        back: async () => undefined
    };
}

beforeEach(async () => {
    machine = new FakeMachine();
    workspace = await openFakeWorkspace(machine, { views: [] }, { activeViewId: null, views: {} } as never);
    page = mount();
    await page.renderApp();
    await until(() => document.body.querySelector('main') !== null);
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
});

describe('a machine that does not answer', () => {
    test('covers the whole workspace with the machine as the subject, and gives it back as it was', async () => {
        await act(async () => machine.lose());
        await until(() => screen() !== null);
        expect(screen()!.textContent).toContain('Fake machine is not answering. It may be asleep.');
        expect(screen()!.querySelector('img')).not.toBeNull();
        expect(buttonWithText('Open another project')).not.toBeNull();
        expect(document.body.querySelector('main')!.hasAttribute('inert')).toBe(true);

        await act(async () => machine.reopen());
        await until(() => screen() === null);
        expect(document.body.querySelector('main')!.hasAttribute('inert')).toBe(false);
    });

    test('lets the person leave a project whose last edits can be saved nowhere, once they agree to drop them', async () => {
        await act(async () => machine.lose());
        await until(() => screen() !== null);
        const { projects } = windowWorkspace()!.connection;
        const leaving = spyOn(projects, 'leave').mockRejectedValue(new Error('Could not save the project'));

        try {
            await clickOn(buttonWithText('Open another project'));
            await until(() => document.body.textContent?.includes('Leave without saving?') === true);
            expect(windowWorkspace()).not.toBeNull();

            await clickOn(buttonWithText('Leave without saving'));
            await until(() => windowWorkspace() === null);
        } finally {
            leaving.mockRestore();
        }
    });

    test('closes an auxiliary window that leaves, since it has no Home to show', async () => {
        const close = spyOn(window, 'close').mockImplementation(() => undefined);
        await act(async () => machine.lose());
        await until(() => screen() !== null);
        setAuxWindowId('aux-1');

        try {
            await clickOn(buttonWithText('Open another project'));
            await until(() => close.mock.calls.length > 0);
            expect(windowWorkspace()).not.toBeNull();
        } finally {
            setAuxWindowId(undefined);
            close.mockRestore();
        }
    });

    test('leaves the workspace alone while a link that just dropped is on its first try back', async () => {
        await act(async () => machine.blink());
        expect(screen()).toBeNull();
        expect(document.body.querySelector('main')!.hasAttribute('inert')).toBe(false);

        await act(async () => machine.reopen());
        expect(screen()).toBeNull();
    });

    test('a switch whose machine never answered shows the machine, and Go back returns', async () => {
        const target: SwitchTarget = { endpointId: MACHINE, summary: null, folder: '/work/website' };
        await act(async () => {
            await projectSwitch.start(target, () => failingRun('No network path to the machine', false));
        });
        await until(() => buttonWithText('Go back') !== null);
        const card = buttonWithText('Go back')!.closest('[role="status"]')!;
        expect(card.textContent).toContain('Fake machine');
        expect(card.textContent).toContain('No network path to the machine');
        expect(card.textContent).not.toContain('website');
        expect(card.querySelector('img')).not.toBeNull();

        await clickOn(buttonWithText('Go back'));
        await until(() => buttonWithText('Go back') === null);
    });

    test('a switch whose project would not open while its machine answered keeps the project card', async () => {
        const target: SwitchTarget = { endpointId: MACHINE, summary: null, folder: '/work/website' };
        await act(async () => {
            await projectSwitch.start(target, () => failingRun('The project folder is no longer there.', true));
        });
        await until(() => buttonWithText('Go back') !== null);
        const card = buttonWithText('Go back')!.closest('[role="status"]')!;
        expect(card.textContent).toContain('website');
        expect(card.textContent).toContain('The project folder is no longer there.');
        expect(card.querySelector('img')).toBeNull();

        await clickOn(buttonWithText('Go back'));
        await until(() => buttonWithText('Go back') === null);
    });
});
