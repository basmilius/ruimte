import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test';
import type { ActionInput } from '@ruimte/actions';
import type { ProjectView, RequestMap } from '@ruimte/contracts';
import type { DesktopBridge } from '@ruimte/desktop-bridge';
import { act } from 'react';
import { perform } from '@/action-port/perform';
import { addArtifactToSidebar } from '@/output/artifact-drag';
import { useLeaveConflict } from '@/project/leave-conflict';
import { deleteProject, openFolderOn, openProject, projectSwitch, showInProject } from '@/project/open';
import { NO_TABS, useWindowTabs } from '@/project/window-tabs';
import { goHome, moveToNewWindow } from '@/project/windows';
import { defaultCanvases } from '@/state/canvas';
import { useDocument } from '@/state/document';
import { followMove } from '@/state/file-moves';
import { useProject } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { textDrafts } from '@/state/text-drafts';
import { dismissClose, useUnsavedClose } from '@/state/unsaved-close';
import { setAuxWindowId } from '@/state/window-target';
import { TransportError } from '@/transport-api/transport';
import { addHandedDeletion, readHandedDeletions } from '@/view-windows/handed-deletions';
import { startMainWindow } from '@/view-windows/main-window';
import { workspaceIsLive } from '@/workspace/connections';
import { windowWorkspace } from '@/workspace/window';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { FAKE_PROJECT, openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const ENDPOINT_ID = 'fake-machine';
const HERE = `${ENDPOINT_ID}:${FAKE_PROJECT.projectId}`;
const NEXT = { ...FAKE_PROJECT, projectId: 'project-next', name: 'Next', folder: '/work/next' };
const VIEW = { kind: 'canvas', id: 'canvas-1', name: 'Main', nodes: [], edges: [], texts: [], lines: [] };
const CONFLICT = { version: 3, rev: 9, name: 'Atlas', color: '#000', views: [] } as never;

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let released: ReturnType<typeof Promise.withResolvers<object>>;

beforeEach(async () => {
    machine = new FakeMachine();
    workspace = await openFakeWorkspace(machine, { views: [VIEW] } as never, { activeViewId: VIEW.id, views: {} } as never);
    machine.answer('project.open', answerOpen);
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

function answerOpen(payload: RequestMap['project.open']['payload']): RequestMap['project.open']['result'] {
    const summary = 'projectId' in payload && payload.projectId === NEXT.projectId ? NEXT : FAKE_PROJECT;

    return {
        summary,
        document: { version: 3, rev: 1, name: summary.name, color: summary.color, views: [VIEW] } as never,
        local: { activeViewId: VIEW.id, views: {} } as never
    };
}

/* The views of the last save the machine was asked for. */
function savedViews(): readonly ProjectView[] {
    return machine.requests('project.save').at(-1)?.content.views ?? [];
}

/* What the save clock does a moment after an edit. */
async function saveNow(): Promise<void> {
    await act(async () => windowWorkspace()!.connection.projects.flush());
}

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

test('an edit that reaches the document past the actions while the project is let go of is saved once it is back', async () => {
    installShell(false);
    holdRelease();
    useDocument.getState().trashView(useDocument.getState().addDrawingView('Sketch'));
    const moving = moveToNewWindow();
    await until(() => machine.requests('project.release').length === 1);
    // What the person deleted before the move goes with its last save.
    expect(useDocument.getState().trashed).toEqual([]);

    await addArtifactToSidebar({ artifactId: 'artifact-1', title: 'Report' });
    const note = defaultCanvases.of(VIEW.id).getState().addNode('note', { x: 0, y: 0 })!;
    const text = defaultCanvases.of(VIEW.id).getState().addText({ x: 0, y: 0 });
    const views = useDocument.getState().views.map((view) => view.id);
    expect(views).toHaveLength(2);

    await act(async () => released.resolve({}));
    expect(await moving).toBe(false);
    await until(() => workspaceIsLive());
    expect(useDocument.getState().views.map((view) => view.id)).toEqual(views);
    await saveNow();
    expect(savedViews()).toHaveLength(2);
    expect(savedViews()[0]).toMatchObject({ nodes: [{ id: note }], texts: [{ id: text }] });
});

test('an edit made on a project that was left is there when a failed switch goes back to it', async () => {
    const next = Promise.withResolvers<never>();
    machine.answer('project.open', (payload) => ('projectId' in payload && payload.projectId === NEXT.projectId ? next.promise : answerOpen(payload)));
    const switching = openProject(ENDPOINT_ID, NEXT.projectId);
    await until(() => machine.requests('project.open').length === 2);
    useDocument.getState().renameView(VIEW.id, 'While opening');
    next.reject(new Error('That project is gone'));
    expect(await switching).toBe('failed');
    const text = defaultCanvases.of(VIEW.id).getState().addText({ x: 0, y: 0 });

    await act(async () => projectSwitch.back());
    expect(workspaceIsLive()).toBe(true);
    await saveNow();
    expect(savedViews()).toMatchObject([{ name: 'While opening', texts: [{ id: text }] }]);
});

/* Leaves for Home and holds the last save of the project, which `refuse` then fails. */
async function leaveWithHeldSave(): Promise<{ leaving: Promise<boolean>; refuse(): void; land(): void }> {
    const save = Promise.withResolvers<{ rev: number }>();
    machine.answer('project.save', () => save.promise);
    useDocument.getState().renameView(VIEW.id, 'Renamed');
    const leaving = goHome();
    await until(() => machine.requests('project.save').length === 1);

    return { leaving, refuse: () => save.reject(new TransportError('internal', 'Disk full')), land: () => save.resolve({ rev: 2 }) };
}

test.each(['refused', 'taken'])('a rename of a file that lands while the last save is out is followed when that save is %s', async (answer) => {
    const viewId = useDocument.getState().addFileView('old.ts', 'old.ts');
    await saveNow();
    machine.sent.length = 0;
    const { leaving, refuse, land } = await leaveWithHeldSave();

    followMove(ENDPOINT_ID, '/work/atlas/old.ts', '/work/atlas/new.ts');
    machine.answer('project.save', () => ({ rev: 3 }));
    (answer === 'refused' ? refuse : land)();

    expect(await leaving).toBe(answer === 'taken');

    if (answer === 'refused') {
        await saveNow();
    }

    expect(savedViews().find((view) => view.id === viewId)).toMatchObject({ path: 'new.ts' });
});

test('the last view an auxiliary window deleted while the last save is out goes to the trash when that save is refused', async () => {
    const viewId = useDocument.getState().addDrawingView('Sketch');
    await saveNow();
    machine.sent.length = 0;
    const stop = startMainWindow();
    const { leaving, refuse } = await leaveWithHeldSave();

    addHandedDeletion(HERE, { viewId, aux: 'aux-1' });
    await act(async () => void window.dispatchEvent(new StorageEvent('storage', { key: null })));
    refuse();

    expect(await leaving).toBe(false);
    stop();
    expect(readHandedDeletions(HERE)).toEqual([]);
    expect(useDocument.getState().trashed.map(({ view }) => view.id)).toEqual([viewId]);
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

    const openWindow = mock();
    installDesktop({ claimWindow: async () => true, openWindow });
    await showInProject(ENDPOINT_ID, NEXT.projectId, VIEW.id, () => undefined);
    expect(openWindow).not.toHaveBeenCalled();
    expect(projectSwitch.state).toMatchObject({ kind: 'failed', reason: 'This project is being deleted.' });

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

test('a project that a failed switch goes back to is not deleted, and one that is being deleted does not come back', async () => {
    const reopened = Promise.withResolvers<void>();
    machine.answer('project.delete', () => ({}));
    machine.answer('project.open', async (payload) => {
        if ('projectId' in payload && payload.projectId === NEXT.projectId) {
            throw new Error('That project is gone');
        }

        await reopened.promise;

        return answerOpen(payload);
    });
    expect(await openProject(ENDPOINT_ID, NEXT.projectId)).toBe('failed');
    const returning = projectSwitch.back();
    await until(() => machine.requests('project.open').length === 3);

    expect(await deleteProject(ENDPOINT_ID, FAKE_PROJECT.projectId, false)).toBe(false);
    reopened.resolve();
    await act(async () => returning);
    expect(workspaceIsLive()).toBe(true);
    expect(machine.requests('project.delete')).toEqual([]);

    expect(await openProject(ENDPOINT_ID, NEXT.projectId)).toBe('failed');
    const aux = Promise.withResolvers<boolean>();
    const deleting = deleteProject(ENDPOINT_ID, FAKE_PROJECT.projectId, false, { save: async () => true, leave: () => aux.promise });
    await act(async () => projectSwitch.back());
    expect(windowWorkspace()).toBeNull();
    aux.resolve(true);
    expect(await deleting).toBe(true);
});

test('a folder that turns out to be the project being deleted does not open', async () => {
    const aux = Promise.withResolvers<boolean>();
    machine.answer('project.delete', () => ({}));
    machine.answer('project.open', (payload) => answerOpen('folder' in payload ? { projectId: NEXT.projectId } : payload));
    const deleting = deleteProject(ENDPOINT_ID, NEXT.projectId, false, { save: async () => true, leave: () => aux.promise });

    expect(await openFolderOn(ENDPOINT_ID, NEXT.folder)).toBe('failed');
    expect(shownProject()).toBe(FAKE_PROJECT.projectId);
    expect(projectSwitch.state).toMatchObject({ reason: 'This project is being deleted.' });
    aux.resolve(true);
    expect(await deleting).toBe(true);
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
