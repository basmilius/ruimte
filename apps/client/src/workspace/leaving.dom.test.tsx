import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import type { ActionInput } from '@ruimte/actions';
import type { DesktopBridge } from '@ruimte/desktop-bridge';
import { act } from 'react';
import { perform } from '@/action-port/perform';
import { addArtifactToSidebar } from '@/output/artifact-drag';
import { useLeaveConflict } from '@/project/leave-conflict';
import { deleteProject, openProject, projectSwitch } from '@/project/open';
import { NO_TABS, useWindowTabs } from '@/project/window-tabs';
import { goHome, moveToNewWindow } from '@/project/windows';
import { defaultCanvases } from '@/state/canvas';
import { useDocument } from '@/state/document';
import { useProject } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { textDrafts } from '@/state/text-drafts';
import { dismissClose, useUnsavedClose } from '@/state/unsaved-close';
import { setAuxWindowId } from '@/state/window-target';
import { workspaceIsLive } from '@/workspace/connections';
import { windowWorkspace } from '@/workspace/window';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { FAKE_PROJECT, openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const ENDPOINT_ID = 'fake-machine';
const HERE = `${ENDPOINT_ID}:${FAKE_PROJECT.projectId}`;
const NEXT = { ...FAKE_PROJECT, projectId: 'project-next', name: 'Next', folder: '/work/next' };
const VIEW = { kind: 'canvas', id: 'canvas-1', title: 'Main', nodes: [], edges: [], texts: [], lines: [] };
const CONFLICT = { version: 3, rev: 9, name: 'Atlas', color: '#000', views: [] } as never;

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let released: ReturnType<typeof Promise.withResolvers<object>>;

beforeEach(async () => {
    machine = new FakeMachine();
    workspace = await openFakeWorkspace(machine, { views: [VIEW] } as never, { activeViewId: VIEW.id, views: {} } as never);
    machine.answer('project.open', (payload) => {
        const summary = 'projectId' in payload && payload.projectId === NEXT.projectId ? NEXT : FAKE_PROJECT;

        return {
            summary,
            document: { version: 3, rev: 1, name: summary.name, color: summary.color, views: [VIEW] } as never,
            local: { activeViewId: VIEW.id, views: {} } as never
        };
    });
    released = Promise.withResolvers();
    page = mount();
    await page.renderApp();
    await until(() => content() !== null);
});

afterEach(async () => {
    released.resolve({});
    await page.unmount();
    workspace.close();
    removeDesktop();
    setAuxWindowId(undefined);
    useWindowTabs.setState({ tabs: NO_TABS });
    useUnsavedClose.setState({ pending: null });
    useLeaveConflict.setState({ answer: null });
    textDrafts.forget(ENDPOINT_ID);
});

function content(): Element | null {
    return document.querySelector('.ade-workspace-content');
}

/* Whether the views of the project are out of reach of a pointer and the keyboard. */
function isFrozen(): boolean {
    return content()!.querySelector(':scope > [inert]') !== null;
}

function shownProject(): string | undefined {
    return useProject.getState().current?.projectId;
}

/* Whether the project acts on a key with Command, the modifier under the shell of `installDesktop`. */
async function takesKey(key: string): Promise<boolean> {
    const event = new KeyboardEvent('keydown', { key, code: `Key${key.toUpperCase()}`, bubbles: true, cancelable: true, metaKey: true });
    await act(async () => void document.body.dispatchEvent(event));

    return event.defaultPrevented;
}

function newCanvas(name: string): ActionInput<'view.create'> {
    return { kind: 'canvas', name, url: null, command: null, path: null, provider: null } as ActionInput<'view.create'>;
}

function holdRelease(): void {
    machine.answer('project.release', () => released.promise as never);
}

function installShell(moves: boolean, asked: unknown[][] = []): void {
    installDesktop({
        claimWindow: async () => true,
        moveToNewWindow: async (...args: Parameters<NonNullable<DesktopBridge['moveToNewWindow']>>) => {
            asked.push(args);

            return moves;
        }
    });
}

test('takes no edits while the machine is told, and a move the shell refuses opens the project again to work in', async () => {
    installShell(false);
    holdRelease();
    const moving = moveToNewWindow();
    await until(() => machine.requests('project.release').length === 1);
    await act(async () => undefined);

    expect(isFrozen()).toBe(true);
    expect(await takesKey('w')).toBe(false);
    await expect(perform('view.create', newCanvas('Lost'))).rejects.toThrow('on its way out');
    expect(useDocument.getState().views.map((view) => view.id)).toEqual([VIEW.id]);

    await act(async () => released.resolve({}));
    expect(await moving).toBe(false);
    await until(() => workspaceIsLive());
    expect(shownProject()).toBe(FAKE_PROJECT.projectId);
    await until(() => !isFrozen());
    await perform('view.create', newCanvas('Kept'));
    expect(useDocument.getState().views).toHaveLength(2);
    expect(await takesKey('w')).toBe(true);
});

test('an edit that reaches the document past the actions is not made while the project is let go of', async () => {
    installShell(false);
    holdRelease();
    useDocument.getState().trashView(useDocument.getState().addDrawingView('Sketch'));
    const moving = moveToNewWindow();
    await until(() => machine.requests('project.release').length === 1);
    // What the person deleted before the move goes with its last save.
    expect(useDocument.getState().trashed).toEqual([]);

    await addArtifactToSidebar({ artifactId: 'artifact-1', title: 'Report' });
    defaultCanvases.of(VIEW.id).getState().addNode('note', { x: 0, y: 0 });
    defaultCanvases.of(VIEW.id).getState().addText({ x: 0, y: 0 });
    expect(useDocument.getState().views.map((view) => view.id)).toEqual([VIEW.id]);
    expect(defaultCanvases.of(VIEW.id).getState().nodes).toEqual({});
    expect(defaultCanvases.of(VIEW.id).getState().texts).toEqual({});

    await act(async () => released.resolve({}));
    expect(await moving).toBe(false);
    await until(() => workspaceIsLive());
    await addArtifactToSidebar({ artifactId: 'artifact-1', title: 'Report' });
    expect(useDocument.getState().views).toHaveLength(2);
});

test.each(['the auxiliary windows leave', 'the machine deletes it'])('a project that is being deleted does not open here while %s', async (moment) => {
    const waits = Promise.withResolvers<void>();
    const wait = (at: string): Promise<void> => (at === moment ? waits.promise : Promise.resolve());
    machine.answer('project.delete', () => wait('the machine deletes it').then(() => ({})) as never);
    const deleting = deleteProject(ENDPOINT_ID, NEXT.projectId, false, {
        save: async () => true,
        leave: () => wait('the auxiliary windows leave').then(() => true)
    });
    await act(async () => undefined);

    await openProject(ENDPOINT_ID, NEXT.projectId);
    expect(shownProject()).toBe(FAKE_PROJECT.projectId);
    expect(workspaceIsLive()).toBe(true);

    waits.resolve();
    expect(await deleting).toBe(true);
    expect(await openProject(ENDPOINT_ID, NEXT.projectId)).toBe('done');
    expect(shownProject()).toBe(NEXT.projectId);
});

test('a project that is opening already is not deleted', async () => {
    useProjectList.getState().setProjects(ENDPOINT_ID, [FAKE_PROJECT, NEXT]);
    holdRelease();
    machine.answer('project.delete', () => ({}));
    const opening = openProject(ENDPOINT_ID, NEXT.projectId);
    await until(() => machine.requests('project.release').length === 1);

    expect(await deleteProject(ENDPOINT_ID, NEXT.projectId, false)).toBe(false);
    released.resolve({});
    expect(await opening).toBe('done');
    expect(machine.requests('project.delete')).toEqual([]);
});

test('a move or Home does nothing while the window is on its way to another project', async () => {
    const asked: unknown[][] = [];
    installShell(true, asked);
    holdRelease();
    const switching = openProject(ENDPOINT_ID, NEXT.projectId);
    await until(() => machine.requests('project.release').length === 1);

    expect(await moveToNewWindow()).toBe(false);
    expect(await goHome()).toBe(false);
    released.resolve({});
    expect(await switching).toBe('done');
    expect(asked).toEqual([]);
    expect(shownProject()).toBe(NEXT.projectId);
    expect(workspaceIsLive()).toBe(true);
});

test('a pick while the project is moved waits for the move, and wins from the tab beside it', async () => {
    const asked: unknown[][] = [];
    installShell(true, asked);
    holdRelease();
    const moving = moveToNewWindow();
    await until(() => machine.requests('project.release').length === 1);
    const picked = openProject(ENDPOINT_ID, NEXT.projectId);
    released.resolve({});

    expect(await moving).toBe(true);
    expect(await picked).toBe('done');
    expect(asked).toEqual([[undefined, HERE]]);
    expect(shownProject()).toBe(NEXT.projectId);
});

test('a move with a conflict asks once, also when the window goes on to the tab beside it', async () => {
    installShell(true);
    useWindowTabs.setState({ tabs: { keys: [HERE, `${ENDPOINT_ID}:${NEXT.projectId}`], active: HERE } });
    useProject.getState().setConflict(CONFLICT);
    const moving = moveToNewWindow();
    await until(() => useLeaveConflict.getState().answer !== null);
    await act(async () => useLeaveConflict.getState().answer!(true));

    expect(await moving).toBe(true);
    expect(useLeaveConflict.getState().answer).toBeNull();
    expect(shownProject()).toBe(NEXT.projectId);
    expect(workspaceIsLive()).toBe(true);
});

test('Home works from a project that was left while the next one would not open', async () => {
    machine.answer('project.open', () => {
        throw new Error('That project is gone');
    });
    expect(await openProject(ENDPOINT_ID, NEXT.projectId)).toBe('failed');
    expect(workspaceIsLive()).toBe(false);

    expect(await goHome()).toBe(true);
    expect(windowWorkspace()).toBeNull();
    expect(projectSwitch.state.kind).toBe('idle');
});

test('an auxiliary window asks about text that is kept nowhere before it lets go of the project', async () => {
    const path = '/work/atlas/greet.ts';
    const close = spyOn(window, 'close').mockImplementation(() => undefined);
    const unkept = spyOn(textDrafts, 'unkept').mockReturnValue([{ endpointId: ENDPOINT_ID, paths: [path] }]);
    const saves = spyOn(textDrafts, 'save').mockResolvedValue(false);
    textDrafts.open(ENDPOINT_ID, path, { text: 'one', mtime: 1 });
    textDrafts.edit(ENDPOINT_ID, path, 'typed');
    setAuxWindowId('aux-1');
    await act(async () => machine.lose());
    await until(() => buttonWithText('Open another project') !== null);

    try {
        for (const _try of ['first', 'second']) {
            await clickOn(buttonWithText('Open another project'));
            await until(() => useUnsavedClose.getState().pending !== null);
            await act(async () => dismissClose());
            expect(workspaceIsLive()).toBe(true);
        }

        expect(close).not.toHaveBeenCalled();
    } finally {
        close.mockRestore();
        unkept.mockRestore();
        saves.mockRestore();
    }
});
