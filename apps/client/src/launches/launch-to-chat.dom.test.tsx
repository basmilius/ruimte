import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { LaunchStatus } from '@ruimte/contracts';
import { act } from 'react';
import { useChatChooser } from '@/chat-offer/chat-chooser';
import { useToasts } from '@/state/toasts';
import { useUi } from '@/state/ui';
import { TransportError } from '@/transport-api/transport';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonNamed, buttonWithText, menuItemNamed } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas } from '../../testing/project-fixtures';

const MAIN = emptyCanvas();
const RUNNING: LaunchStatus = {
    projectId: 'project-atlas',
    launchId: 'web',
    sessionId: 'launch-web',
    kind: 'service',
    state: 'running',
    exitCode: null,
    startedAt: 1_000,
    endedAt: null,
    port: null,
    url: null,
    stopped: false
};
const FAILED: LaunchStatus = { ...RUNNING, state: 'exited', exitCode: 1, endedAt: 253_000 };

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

beforeEach(async () => {
    machine = new FakeMachine();
    machine.answer('launches.read', () => ({
        rev: 1,
        launches: [{ id: 'web', name: 'Web app', kind: 'service' as const, command: 'bun run dev', shared: false }],
        approved: ['web']
    }));
    machine.answer('session.attach', () => ({
        screen: Array.from({ length: 100 }, (_, i) => `\x1b[31mline ${i + 1}\x1b[0m`).join('\r\n'),
        cols: 80,
        rows: 24,
        exited: true
    }));
    workspace = await openFakeWorkspace(machine, { views: [MAIN] }, { activeViewId: MAIN.id, views: {} });
    page = mount();
    await page.renderApp();
    await until(() => machine.requests('launches.read').length > 0);
    await report(RUNNING);
});

afterEach(async () => {
    await act(async () => {
        useChatChooser.getState().close();
        useToasts.setState({ toasts: [] });
        useUi.getState().setPanel({ open: false, kind: 'launches' });
    });
    await page.unmount();
    workspace.close();
});

async function report(status: LaunchStatus): Promise<void> {
    await act(async () => machine.emit('launch.status', status));
}

function expectLastLines(): void {
    const { offer } = useChatChooser.getState().request!;
    const [origin, fence, first] = offer.block.split('\n');

    expect(origin).toBe('Launch "Web app", exit code 1 after 4 min, last 80 lines');
    expect([fence, first]).toEqual(['```', 'line 21']);
    expect(offer.block).toEndWith('\nline 100\n```');
    expect(offer.label).toBe('last 80 lines of Web app');
}

describe('a launch that failed', () => {
    test('goes to a chat from its toast with its name, exit code, time and last lines, without the panel', async () => {
        await report(FAILED);
        await until(() => buttonWithText('Add to chat') !== null);
        await clickOn(buttonWithText('Add to chat'));
        await until(() => useChatChooser.getState().request !== null);

        expectLastLines();
        expect(machine.requests('session.attach')).toEqual([{ sessionId: 'launch-web', follow: true }]);
        expect(machine.requests('session.detach')).toEqual([{ sessionId: 'launch-web' }]);
    });

    test('goes to a chat from the worktree it failed in, while the project folder has a run of its own', async () => {
        const inWorktree = { ...FAILED, sessionId: 'launch-web-checkout', worktree: '/worktrees/checkout' };
        await act(async () => machine.emit('launch.worktreeStatus', inWorktree));
        await until(() => buttonWithText('Add to chat') !== null);
        await clickOn(buttonWithText('Add to chat'));
        await until(() => useChatChooser.getState().request !== null);

        expectLastLines();
        expect(useChatChooser.getState().request?.offer.source).toEqual({ folder: '/worktrees/checkout' });
        expect(machine.requests('session.attach')).toEqual([{ sessionId: 'launch-web-checkout', follow: true }]);
    });

    test('has the same button in the panel, which a launch that runs has not', async () => {
        await act(async () => useUi.getState().setPanel({ open: true, kind: 'launches' }));
        await until(() => buttonNamed('Stop Web app') !== null);
        expect(buttonNamed('Add to chat')).toBeNull();

        await report(FAILED);
        await until(() => buttonNamed('Add to chat') !== null);
        await act(async () => useToasts.setState({ toasts: [] }));
        await clickOn(buttonNamed('Add to chat'));
        await until(() => useChatChooser.getState().request !== null);

        expectLastLines();
        // The panel still draws it, so its session stays attached.
        expect(machine.requests('session.detach')).toEqual([]);
    });

    test('gives a selection in its output to a chat as well, while it runs without an exit code', async () => {
        machine.answer('session.attach', () => ({ screen: 'ready\r\nlistening on 5210', cols: 80, rows: 24, exited: false }));
        await act(async () => useUi.getState().setPanel({ open: true, kind: 'launches' }));
        await until(() => machine.requests('session.attach').length > 0 && document.querySelector('.bg-term-bg textarea') !== null);
        const openMenu = async (): Promise<void> => {
            await act(async () => {
                document
                    .querySelector('.bg-term-bg')!
                    .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 40, button: 2 }));
            });
            await until(() => menuItemNamed('Add to chat') !== null);
        };

        await openMenu();
        await clickOn(menuItemNamed('Select all'));
        await until(() => menuItemNamed('Add to chat') === null);
        await openMenu();
        await clickOn(menuItemNamed('Add to chat'));
        await until(() => useChatChooser.getState().request !== null);

        expect(useChatChooser.getState().request?.offer.block).toBe('Launch "Web app", 2 lines\n```\nready\nlistening on 5210\n```');
    });

    test.each(['', '\r\n  \r\n'])('says so when it wrote nothing, without an empty block', async (screen) => {
        machine.answer('session.attach', () => ({ screen, cols: 80, rows: 24, exited: true }));
        await report(FAILED);
        await until(() => buttonWithText('Add to chat') !== null);
        await clickOn(buttonWithText('Add to chat'));
        await until(() => useChatChooser.getState().request !== null);

        const { offer } = useChatChooser.getState().request!;
        expect(offer.block).toBe('Launch "Web app", exit code 1 after 4 min, no output');
        expect(offer.label).toBe('the exit code of Web app (no output)');
    });

    test('says why when its output cannot be read', async () => {
        machine.answer('session.attach', () => {
            throw new TransportError('session-not-found', 'The session is gone');
        });
        await report(FAILED);
        await until(() => buttonWithText('Add to chat') !== null);
        await clickOn(buttonWithText('Add to chat'));

        await until(() => useToasts.getState().toasts.some((toast) => toast.title === 'Could not read the output of Web app'));
        expect(useChatChooser.getState().request).toBeNull();
    });

    test('takes its toast away once it runs again, since that output is gone', async () => {
        await report(FAILED);
        await until(() => useToasts.getState().toasts.length === 1);
        await report({ ...RUNNING, startedAt: 300_000 });

        expect(useToasts.getState().toasts).toEqual([]);
    });
});
