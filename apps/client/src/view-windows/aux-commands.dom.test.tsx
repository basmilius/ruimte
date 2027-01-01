import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { isApplePlatform } from '@adecore/ui';
import type { ProjectDocument, ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { useEndingAgents } from '@/agents/end-children';
import { runMenuCommand } from '@/commands/run';
import { viewDialog } from '@/project/dialogs';
import { showChatIn } from '@/project/new-chat';
import { useDocument } from '@/state/document';
import { currentProjectKey, useProject } from '@/state/project';
import { setAuxWindowId } from '@/state/window-target';
import { usePendingViews } from '@/view-windows/pending-views';
import { useVoice } from '@/voice/state';
import { MOD, clickOn, mount, pressKey, until, type Mounted } from '../../testing/dom';
import { buttonWithText, installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { FAKE_PROJECT, openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { canvasOf, projectSummary } from '../../testing/project-fixtures';

const CHAT: ProjectView = { kind: 'chat', id: 'talk', name: 'Talk', node: {} };

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let project: string;
let opened: unknown[][];
let relayed: string[];
let closed: number;
let say: ((from: string, text: string) => void) | null;

const originalClose = window.close;

function standsHere(viewId: string): boolean {
    return page.host.querySelector(`[data-split-cell][data-view-id="${viewId}"]`) !== null;
}

/* A row the palette has runs once the click has closed the menu, so this waits for what it does. */
async function runFromMenu(id: string, done: () => boolean): Promise<void> {
    await act(async () => runMenuCommand(id));
    await until(done);
}

/* The auxiliary window `w1` with one view in it. The other views stay with the window that has the project. */
async function openAuxWindow(viewId: string): Promise<void> {
    await act(async () => say!(project, JSON.stringify({ type: 'give', items: [{ kind: 'view', id: viewId }] })));
    await until(() => standsHere(viewId));
    opened.length = 0;
    relayed.length = 0;
}

beforeEach(async () => {
    opened = [];
    relayed = [];
    closed = 0;
    say = null;
    window.close = () => void (closed += 1);
    installDesktop({
        // The platform the keys of `MOD` are for.
        platform: isApplePlatform() ? 'darwin' : 'linux',
        auxWindows: async () => ['w1'],
        onWindowMessage: (listener) => {
            say = listener;

            return () => undefined;
        },
        openWindow: (...args) => void opened.push(args),
        postToWindow: async (_to, text) => {
            const message = JSON.parse(text) as { type: string; command?: string };

            if (message.type === 'run') {
                relayed.push(message.command!);
            }

            return true;
        }
    });
    setAuxWindowId('w1');
    machine = new FakeMachine();
    machine.answer('project.save', ({ baseRev }) => ({ rev: baseRev + 1 }) as never);
    workspace = await openFakeWorkspace(machine, { views: [canvasOf('main'), canvasOf('other'), CHAT] }, { activeViewId: 'main', views: {} });
    project = currentProjectKey()!;
    page = mount();
    await page.renderApp();
    // The workspace loads after the window is drawn, and what is said before it listens is lost.
    await until(() => say !== null);
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
    removeDesktop();
    setAuxWindowId(undefined);
    usePendingViews.getState().set([]);
    window.close = originalClose;
    localStorage.clear();
});

describe('a conflict in an auxiliary window', () => {
    for (const [button, name, saves] of [
        ['Keep mine', 'Mine', 1],
        ['Take the file', 'Theirs', 0]
    ] as const) {
        test(`is answered there with ${button}`, async () => {
            await openAuxWindow('other');
            const file = {
                version: 3,
                rev: 2,
                name: FAKE_PROJECT.name,
                color: FAKE_PROJECT.color,
                views: [canvasOf('main'), { ...canvasOf('other'), name: 'Theirs' }, CHAT]
            };

            await act(async () => {
                useDocument.getState().renameView('other', 'Mine');
                machine.emit('project.changed', { projectId: FAKE_PROJECT.projectId, document: file as ProjectDocument });
            });
            await until(() => page.host.textContent!.includes('The project changed on disk while you had unsaved changes.'));

            await clickOn(buttonWithText(button));
            await until(() => useProject.getState().conflict === null && !useProject.getState().dirty);
            expect(useDocument.getState().views.find((view) => view.id === 'other')?.name).toBe(name);
            expect(machine.requests('project.save')).toHaveLength(saves);
        });
    }
});

describe('a command about a view, given in an auxiliary window', () => {
    test('flags the view in front there', async () => {
        await openAuxWindow('talk');

        await pressKey(document.body, 'f', { ...MOD, altKey: true });

        expect(Object.keys(useDocument.getState().flags)).toEqual(['talk']);
        expect(relayed).toEqual([]);
    });

    test('shares, duplicates and opens the settings of the view in front there', async () => {
        await openAuxWindow('other');

        await runFromMenu('view-share', () => useDocument.getState().shared.includes('other'));
        await runFromMenu('view-duplicate', () => useDocument.getState().views.length === 4);
        await runFromMenu('view-settings', () => viewDialog.get() !== null);

        expect(viewDialog.get()).toEqual({ kind: 'settings', viewId: 'other' });
        expect(relayed).toEqual([]);

        await act(async () => viewDialog.set(null));
    });

    test('Put on Canvas brings the window that shows the canvas to the front', async () => {
        await openAuxWindow('talk');

        await runFromMenu('view-put-on-canvas', () => useDocument.getState().views.length === 2);

        expect(opened).toEqual([[project, 'main']]);
    });

    test('deleting the only view closes the window at once and leaves the Undo to the window that has the project', async () => {
        await openAuxWindow('talk');

        await runFromMenu('view-delete', () => closed > 0);

        expect(closed).toBe(1);
        expect(opened).toEqual([[project]]);
        expect(buttonWithText('Undo')).toBeNull();
        // A page that goes purges its own trash, which would end the chat before the Undo ran out.
        expect(useDocument.getState().trashed).toEqual([]);
        expect(machine.requests('project.save')).toEqual([]);
    });

    test('deleting the only view asks about the agents it opened before the window goes', async () => {
        machine.answer('agent.children', () => ({ nodeIds: ['helper'] }));
        await openAuxWindow('talk');

        await runFromMenu('view-delete', () => useEndingAgents.getState().pending !== null);
        expect(closed).toBe(0);

        await until(() => buttonWithText('Delete') !== null);
        await clickOn(buttonWithText('Delete'));
        await until(() => closed > 0);
        expect(opened).toEqual([[project]]);
    });

    test('deleting one of two views offers the Undo there, which puts the view back in its grid', async () => {
        await openAuxWindow('talk');
        await openAuxWindow('other');

        await runFromMenu('view-delete', () => !standsHere('other'));
        expect(closed).toBe(0);

        await clickOn(buttonWithText('Undo'));
        await until(() => standsHere('other'));
        expect(opened).toEqual([]);

        await runFromMenu('view-delete', () => !standsHere('other'));
        await runFromMenu('view-delete', () => closed > 0);
        expect(closed).toBe(1);
    });
});

describe('an auxiliary window stays in its project', () => {
    test('New Chat runs in the window that has the project', async () => {
        await openAuxWindow('talk');

        await pressKey(document.body, 'n', { ...MOD, altKey: true });

        expect(relayed).toEqual(['chat-new']);
        expect(machine.requests('project.newChat')).toEqual([]);
    });

    test('a chat that moved to another project shows in the window of that project', async () => {
        const vinyl = projectSummary('project-vinyl', 'vinyl-shelf', '/work/vinyl-shelf');
        machine.answer('project.open', () => ({
            summary: vinyl,
            document: { version: 3 as const, rev: 1, name: vinyl.name, color: vinyl.color, views: [CHAT] },
            local: { activeViewId: 'talk', views: {} }
        }));
        await openAuxWindow('talk');

        await act(async () => showChatIn('fake-machine', 'project-vinyl', 'talk'));

        expect(opened).toEqual([['fake-machine:project-vinyl', 'talk']]);
        expect(currentProjectKey()).toBe(project);
    });
});

test('an auxiliary window whose machine does not answer offers another try and no other project', async () => {
    await openAuxWindow('talk');

    await act(async () => machine.lose());
    await until(() => buttonWithText('Try again') !== null);

    expect(buttonWithText('Open another project')).toBeNull();
});

describe('the key of a command the auxiliary window leaves to the other one', () => {
    test('goes there', async () => {
        await openAuxWindow('talk');

        await pressKey(document.body, 't', MOD);

        expect(relayed).toEqual(['view-new']);
        expect(useDocument.getState().views).toHaveLength(3);
    });

    test('stays with what has the focus when that takes it', async () => {
        await openAuxWindow('talk');
        const field = document.createElement('input');
        field.addEventListener('keydown', (event) => event.preventDefault());
        page.host.append(field);

        await pressKey(field, 't', MOD);

        expect(relayed).toEqual([]);
    });

    test('is left alone for Voice, which this window has no overlay for', async () => {
        await openAuxWindow('talk');
        await act(async () => useVoice.setState({ credential: { configured: true, persistent: true } }));
        const free: boolean[] = [];
        const hear = (event: Event): void => void free.push(!event.defaultPrevented);
        document.body.addEventListener('keydown', hear);

        await pressKey(document.body, 'm', { ...MOD, shiftKey: true });

        document.body.removeEventListener('keydown', hear);
        expect(free).toEqual([true]);
        expect(useVoice.getState().phase).toBe('idle');
        expect(relayed).toEqual([]);
    });
});
