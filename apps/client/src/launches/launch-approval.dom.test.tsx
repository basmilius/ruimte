import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { REQUEST_SCHEMAS, type LaunchApproval, type LaunchHeld, type LaunchStartResult, type ProjectView, type RequestType } from '@ruimte/contracts';
import { act } from 'react';
import { launchApprovalAnswers } from '@/launches/approval-answer';
import { startLaunchApprovalWatch } from '@/launches/approval-watch';
import { useLaunches } from '@/launches/state';
import { useLaunchApprovals } from '@/state/launch-approvals';
import { defaultProjectStore } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { useUi } from '@/state/ui';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, everything } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas, idleChatInfo, projectSummary } from '../../testing/project-fixtures';

const ENDPOINT_ID = 'fake-machine';
const PROJECT_ID = 'project-atlas';
const MAIN = emptyCanvas();

const HELD: LaunchHeld = { launchId: 'dev', command: 'bun run dev', cwd: '/work/atlas', env: { PORT: '5173' }, name: 'Dev' };

const CARD: LaunchApproval = {
    requestId: 'card-1',
    projectId: PROJECT_ID,
    launchId: 'dev',
    name: 'Dev',
    held: [HELD],
    restart: false,
    changed: false,
    createdAt: 1,
    expiresAt: 2
};

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let stopWatch: () => void;

function text(): string {
    return page.host.textContent ?? '';
}

function startButton(): HTMLButtonElement | null {
    return page.host.querySelector<HTMLButtonElement>('button[aria-label="Launch Dev"]');
}

/* Answers a start the way a machine does for a launch nobody approved: the card first, then the held answer. */
function holdStart(card: LaunchApproval = CARD): void {
    machine.answer('launch.start', (): LaunchStartResult => {
        machine.emit('launch.approvals', { approvals: [card] });

        return { outcome: 'held', held: card.held, requestId: card.requestId };
    });
}

/* A chat of the project, in front of the window in place of a canvas, so no prompt stack stands on screen. */
const CHAT: ProjectView = { kind: 'chat', id: 'notes-chat', name: 'Notes', node: { provider: 'claude' } };

async function open(front: 'canvas' | 'chat' = 'canvas'): Promise<void> {
    const views = front === 'canvas' ? [MAIN] : [CHAT, MAIN];
    workspace = await openFakeWorkspace(machine, { views } as never, { activeViewId: views[0]!.id, views: {} });
    page = mount();
    await page.renderApp();
    // The client's boot starts this watch beside every other; the harness renders the window alone.
    stopWatch = startLaunchApprovalWatch();
    await act(async () => useUi.getState().setPanel({ open: true, kind: 'launches' }));
    await until(() => startButton() !== null);
}

beforeEach(() => {
    machine = new FakeMachine();
    machine.answer('chat.attach', ({ chatId }) => ({ info: idleChatInfo(chatId), items: [], seq: 0 }) as never);
    machine.answer('launches.read', () => ({
        rev: 1,
        launches: [{ id: 'dev', name: 'Dev', kind: 'service' as const, command: 'bun run dev', url: 'http://localhost:5173', shared: false }],
        approved: []
    }));
});

afterEach(async () => {
    stopWatch();
    await act(async () => useUi.getState().setPanel({ open: false, kind: 'launches' }));
    await act(async () => useLaunchApprovals.getState().forget(ENDPOINT_ID));
    await page.unmount();
    workspace.close();
});

describe('a held launch', () => {
    test('in a worktree shows the port it runs on there, and the value of the launch it replaces', async () => {
        holdStart({ ...CARD, worktree: '/trees/fix', held: [{ ...HELD, env: { PORT: '5199', MODE: 'dev' }, worktreePort: { port: 4310, variable: 'PORT' } }] });
        await open();
        await clickOn(startButton());
        await until(() => text().includes('Run Dev in the worktree fix?'));

        expect(text()).toContain('PORT=4310 the port of this worktree, instead of 5199');
        expect(text()).not.toContain('PORT=5199');
        expect(text()).toContain('MODE=dev');
    });

    test("a person's start raises the card in the prompt stack, and its yes approves it over the wire", async () => {
        holdStart();
        machine.answer('launch.approve', () => {
            machine.emit('launch.approvals', { approvals: [] });

            return { accepted: true, start: { outcome: 'started' as const } };
        });
        await open();

        await clickOn(startButton());
        await until(() => text().includes('Run Dev on this machine?'));

        expect(text()).toContain('Launches');
        expect(text()).toContain('/work/atlas $ bun run dev');
        expect(text()).toContain('PORT=5173');
        expect(machine.requests('launch.start')).toEqual([{ projectId: PROJECT_ID, launchId: 'dev' }]);
        // The card asks, and no dialog beside it.
        expect(everything()).not.toContain('Run a command from the project file?');

        await clickOn(buttonWithText('Approve and start'));
        await until(() => machine.requests('launch.approve').length === 1);

        expect(machine.requests('launch.approve')).toEqual([{ requestId: CARD.requestId }]);
        await until(() => !text().includes('Run Dev on this machine?'));
        // The yes went to the card; no start carried an approval of its own.
        expect(machine.requests('launch.start').every((payload) => payload.approve !== true)).toBe(true);
    });

    test.each(['the rail', 'the panel'])('a question a start from the menu of %s raises closes that menu', async (place) => {
        holdStart();
        await open('chat');
        const triggers = [...page.host.querySelectorAll<HTMLButtonElement>('button[aria-label="Launches"][aria-haspopup="menu"]')];
        const trigger = triggers.find((button) => (button.closest('nav') !== null) === (place === 'the rail')) ?? null;
        await clickOn(trigger);
        await until(() => document.querySelector('[role="menu"] [aria-label="Launch Dev"]') !== null);

        await clickOn(document.querySelector<HTMLElement>('[role="menu"] [aria-label="Launch Dev"]'));
        await until(() => everything().includes('Run Dev on this machine?'));

        await until(() => trigger?.getAttribute('aria-expanded') === 'false');
    });

    test('Not now declines the card and starts nothing', async () => {
        machine.answer('launch.decline', () => ({ accepted: true }));
        await open();
        await act(async () => machine.emit('launch.approvals', { approvals: [CARD] }));
        await until(() => text().includes('Run Dev on this machine?'));

        await clickOn(buttonWithText('Not now'));
        await until(() => machine.requests('launch.decline').length === 1);

        expect(machine.requests('launch.decline')).toEqual([{ requestId: CARD.requestId }]);
        expect(machine.requests('launch.approve')).toEqual([]);
    });

    test('a machine before the cards asks in a dialog that names what runs, and its yes starts with the approval', async () => {
        machine.answersOnly(Object.keys(REQUEST_SCHEMAS).filter((type) => !type.startsWith('launch.approv') && type !== 'launch.decline') as RequestType[]);
        machine.answer('launch.start', ({ approve }): LaunchStartResult => (approve === true ? { outcome: 'started' } : { outcome: 'held', held: [HELD] }));
        await open();

        await clickOn(startButton());
        // The dialog stands over the window, outside the workspace's own tree.
        await until(() => everything().includes('Run a command from the project file?'));

        expect(everything()).toContain('/work/atlas $ bun run dev');
        await clickOn(buttonWithText('Launch'));
        await until(() => machine.requests('launch.start').length === 2);

        expect(machine.requests('launch.start').at(-1)).toEqual({ projectId: PROJECT_ID, launchId: 'dev', approve: true, replace: false });
        expect(machine.requests('launch.approve')).toEqual([]);
    });

    test('with no canvas on screen the chip asks the card itself, and its yes goes to the card', async () => {
        holdStart();
        machine.answer('launch.approve', () => ({ accepted: true, start: { outcome: 'started' as const } }));
        await open('chat');

        await clickOn(startButton());
        await until(() => everything().includes('Run Dev on this machine?'));

        expect(everything()).toContain('/work/atlas $ bun run dev');
        expect(buttonWithText('Cancel')).toBeNull();
        expect(everything()).not.toContain('Run a command from the project file?');
        await clickOn(buttonWithText('Approve and start'));
        await until(() => machine.requests('launch.approve').length === 1);

        expect(machine.requests('launch.approve')).toEqual([{ requestId: CARD.requestId }]);
        await until(() => !everything().includes('Run Dev on this machine?'));
        expect(machine.requests('launch.start')).toEqual([{ projectId: PROJECT_ID, launchId: 'dev' }]);
    });

    test('the dialog of a group names each launch it starts', async () => {
        holdStart({ ...CARD, name: 'Stack', held: [HELD, { ...HELD, launchId: 'api', name: 'API server', command: 'bun run api' }] });
        await open('chat');

        await clickOn(startButton());
        await until(() => everything().includes('Stack starts these once you approve them:'));

        expect(everything()).toContain('API server');
    });

    test('the dialog never calls the card gone while the start after its own yes runs', async () => {
        const started = Promise.withResolvers<{ accepted: boolean }>();

        holdStart();
        machine.answer('launch.approve', () => {
            machine.emit('launch.approvals', { approvals: [] });

            return started.promise as never;
        });
        await open('chat');

        await clickOn(startButton());
        await until(() => buttonWithText('Approve and start') !== null);
        await clickOn(buttonWithText('Approve and start'));
        await until(() => everything().includes('Approving'));

        expect(everything()).not.toContain('This card is gone');
        started.resolve({ accepted: true });
        await until(() => !everything().includes('Run Dev on this machine?'));
    });

    test('a held start that answers after the person went to another project opens no dialog there', async () => {
        const reply = Promise.withResolvers<LaunchStartResult>();

        machine.answer('launch.start', () => reply.promise as never);
        await open('chat');
        await clickOn(startButton());

        await act(async () => {
            const { current } = defaultProjectStore.getState();
            defaultProjectStore.setState({ current: { ...current!, projectId: 'project-other' } });
            reply.resolve({ outcome: 'held', held: [HELD], requestId: CARD.requestId });
            await reply.promise;
        });

        expect(useLaunches.getState().ask).toBeNull();
        expect(everything()).not.toContain('on this machine?');
    });

    test('a port held by a launch of another project is named with that project, not with the launch here of the same id', async () => {
        machine.answer('launch.start', ({ replace }): LaunchStartResult =>
            replace === true ? { outcome: 'started' } : { outcome: 'busy', busy: { projectId: 'project-shop', launchId: 'dev', port: 5173 } }
        );
        await open();
        await act(async () => {
            useProjectList.getState().patchProject(ENDPOINT_ID, projectSummary('project-shop', 'Shop', '/work/shop'));
            useLaunches.getState().setDocument(ENDPOINT_ID, 'project-shop', {
                rev: 1,
                launches: [{ id: 'dev', name: 'Storefront', kind: 'service', command: 'bun run dev', shared: false }],
                approved: []
            });
        });

        await clickOn(startButton());
        await until(() => everything().includes('Port 5173 is in use'));

        expect(everything()).toContain('Stop Storefront in the project Shop and launch Dev?');
        await clickOn(buttonWithText('Stop and launch'));
        await until(() => machine.requests('launch.start').at(-1)?.replace === true);
    });

    test('a busy start that answers after the person went to another project asks nothing there', async () => {
        const reply = Promise.withResolvers<LaunchStartResult>();

        machine.answer('launch.start', () => reply.promise);
        await open();
        await clickOn(startButton());

        await act(async () => {
            const { current } = defaultProjectStore.getState();
            defaultProjectStore.setState({ current: { ...current!, projectId: 'project-other' } });
            reply.resolve({ outcome: 'busy', busy: { projectId: 'project-other', launchId: 'web', port: 5173 } });
            await reply.promise;
        });

        expect(useLaunches.getState().ask).toBeNull();
    });

    test('a card of another project stands on no canvas or Launches here, and a port in use after its yes is told', async () => {
        const other: LaunchApproval = { ...CARD, requestId: 'card-shop', projectId: 'project-shop', name: 'Storefront' };

        machine.answer('launch.approve', () => ({
            accepted: true,
            start: { outcome: 'busy' as const, busy: { projectId: 'project-atlas', launchId: 'dev', port: 5173 } }
        }));
        await open();
        await act(async () => machine.emit('launch.approvals', { approvals: [other] }));
        await until(() => useLaunchApprovals.getState().proposals[ENDPOINT_ID]?.length === 1);

        expect(everything()).not.toContain('Storefront');

        // As the card under Needs you answers it, for a chat of a project that is not on screen.
        await act(async () => expect(await launchApprovalAnswers.approve(ENDPOINT_ID, other)).toBe(true));
        await until(() => everything().includes('Could not launch Storefront'));

        expect(everything()).toContain('Port 5173 is in use.');
        expect(useLaunches.getState().ask).toBeNull();
        expect(machine.requests('launch.approve')).toEqual([{ requestId: 'card-shop' }]);
    });

    test('Not now in the chip declines the card', async () => {
        holdStart();
        machine.answer('launch.decline', () => ({ accepted: true }));
        await open('chat');

        await clickOn(startButton());
        await until(() => buttonWithText('Not now') !== null);
        await clickOn(buttonWithText('Not now'));
        await until(() => machine.requests('launch.decline').length === 1);

        expect(machine.requests('launch.decline')).toEqual([{ requestId: CARD.requestId }]);
        expect(machine.requests('launch.approve')).toEqual([]);
    });

    test('a card that changed since it asked says so in the chip, and approves nothing', async () => {
        holdStart({ ...CARD, changed: true });
        await open('chat');

        await clickOn(startButton());
        await until(() => everything().includes('Dev changed after this card appeared'));

        expect(buttonWithText('Approve and start')!.disabled).toBe(true);
        expect(machine.requests('launch.approve')).toEqual([]);
    });

    test('a yes the machine no longer takes says the card is gone, and starts nothing', async () => {
        holdStart();
        machine.answer('launch.approve', () => ({ accepted: false }));
        await open('chat');

        await clickOn(startButton());
        await until(() => buttonWithText('Approve and start') !== null);
        await clickOn(buttonWithText('Approve and start'));
        await until(() => everything().includes('Already answered or expired'));

        expect(machine.requests('launch.start')).toHaveLength(1);
    });

    test('a machine with cards that could raise none says so, and never approves the launch as it runs now', async () => {
        machine.answer('launch.start', (): LaunchStartResult => ({ outcome: 'held', held: [HELD] }));
        await open();

        await clickOn(startButton());
        await until(() => everything().includes('Could not ask to launch Dev'));

        expect(everything()).toContain('Too many approvals are waiting on this machine.');
        expect(everything()).not.toContain('Run a command from the project file?');
        expect(machine.requests('launch.start')).toEqual([{ projectId: PROJECT_ID, launchId: 'dev' }]);
    });
});
