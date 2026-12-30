import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import type { ProjectDocument, ProjectLocal, ProjectSummary } from '@ruimte/contracts';
import { auxWindowKey } from '@ruimte/desktop-bridge';
import { localIdOf, readClientLocal, writeClientLocal } from '@/clients/project/client-local';
import { commandPlace, provideCommandRelay } from '@/commands/behavior';
import type { DesktopBridge } from '@/desktop/bridge';
import { viewIdsIn } from '@/layout/split';
import { undoLatestDeletion } from '@/project/view-trash';
import { useDocument } from '@/state/document';
import { useProject } from '@/state/project';
import { useToasts } from '@/state/toasts';
import { setAuxWindowId } from '@/state/window-target';
import type { Workspace } from '@/workspace/connections';
import { useWindow } from '@/workspace/window';
import { memoryStorage } from '../../testing/memory-storage';
import { canvasOf } from '../../testing/project-fixtures';
import { settleAll } from '../../testing/settle';
import { AUX_COMMAND_RELAY } from './aux-commands';
import { startAuxWindow } from './aux-window';
import { carryToWindows, watchDragOut, windowDragType } from './drag';
import { addHandedDeletion, readHandedDeletions } from './handed-deletions';
import { answerToLeave } from './leave-channel';
import { auxWindowsOf, startMainWindow } from './main-window';
import type { WindowMessage } from './messages';
import { usePendingViews } from './pending-views';
import { readAuxViews, writeAuxViews } from './registry';
import { endFollowing, moveToMainWindow, moveToNewWindow, startFollowing } from './windows';

const PROJECT = 'local:p1';

function document(ids: readonly string[]): ProjectDocument {
    return { version: 3, rev: 1, name: 'p', color: '#000', views: ids.map((id) => canvasOf(id)) };
}

function side(...ids: string[]): ProjectLocal {
    return {
        activeViewId: ids[0] ?? null,
        views: {},
        layout: { columns: ids.map((viewId) => ({ size: 1 / ids.length, cells: [{ viewId, size: 1 }] })), focus: { column: 0, cell: 0 } }
    };
}

function standing(): string[] {
    const { layout } = useDocument.getState();

    return layout === null ? [] : viewIdsIn(layout);
}

interface FakeShell {
    alive: string[];
    opened: unknown[][];
    drags: unknown[][];
    posted: { to: string; message: WindowMessage }[];
    bridge: Partial<DesktopBridge>;
    changed(): void;
    closed(key: string): void;
    message(from: string, message: WindowMessage): void;
}

/* A shell that keeps the windows named in `alive` and hands every message on. */
function fakeShell(alive: string[]): FakeShell {
    const listeners = { changed: [] as (() => void)[], closed: [] as ((key: string) => void)[], message: [] as ((from: string, text: string) => void)[] };
    const listen =
        <Listener>(list: Listener[]) =>
        (listener: Listener): (() => void) => {
            list.push(listener);

            return () => void list.splice(list.indexOf(listener), 1);
        };
    const shell: FakeShell = {
        alive,
        opened: [],
        drags: [],
        posted: [],
        bridge: {
            auxWindows: async () => [...shell.alive],
            onAuxWindows: listen(listeners.changed),
            onAuxWindowClosed: listen(listeners.closed),
            onWindowMessage: listen(listeners.message),
            openWindow: (...args) => void shell.opened.push(args),
            viewDrag: async (...args) => {
                shell.drags.push(args);

                return true;
            },
            postToWindow: async (to, text) => {
                shell.posted.push({ to, message: JSON.parse(text) as WindowMessage });

                return true;
            }
        },
        changed: () => listeners.changed.forEach((listener) => listener()),
        closed: (key) => listeners.closed.forEach((listener) => listener(key)),
        message: (from, message) => listeners.message.forEach((listener) => listener(from, JSON.stringify(message)))
    };

    return shell;
}

const scope = globalThis as unknown as { window?: unknown; localStorage?: Storage };
const before = { window: scope.window, localStorage: scope.localStorage };
let stop: () => void = () => undefined;

function open(shell: FakeShell, ids: readonly string[], local: ProjectLocal): void {
    scope.window = { ruimteDesktop: shell.bridge, addEventListener: () => undefined, removeEventListener: () => undefined };
    useDocument.getState().load(document(ids), local);
    useProject.getState().setCurrent({ projectId: 'p1', name: 'P' } as ProjectSummary, 1, 'local');
}

function trash(): string[] {
    return useDocument.getState().trashed.map(({ view }) => view.id);
}

/* Call before the window starts. The answer tells it that another window wrote to the storage. */
function followStorage(): () => void {
    const listeners: ((event: { key: null }) => void)[] = [];
    Object.assign(scope.window as object, {
        addEventListener: (type: string, listener: (event: { key: null }) => void) => void (type === 'storage' && listeners.push(listener))
    });

    return () => listeners.forEach((listener) => listener({ key: null }));
}

beforeEach(() => {
    scope.localStorage = memoryStorage() as unknown as Storage;
});

afterEach(() => {
    stop();
    stop = () => undefined;
    provideCommandRelay(null);
    setAuxWindowId(undefined);
    usePendingViews.getState().set([]);
    useProject.getState().setCurrent(null, 0, null);
    scope.window = before.window;
    scope.localStorage = before.localStorage;
});

describe('the window that has the project', () => {
    test('leaves a view an auxiliary window has out of its grid, and brings that window to a person who asks for the view', async () => {
        const shell = fakeShell(['w1']);
        writeAuxViews(auxWindowKey(PROJECT, 'w1'), ['b']);
        open(shell, ['a', 'b'], side('a', 'b'));
        stop = startMainWindow();
        await settleAll();

        expect(standing()).toEqual(['a']);

        useDocument.getState().setActiveView('b');

        expect(standing()).toEqual(['a']);
        expect(shell.opened).toEqual([[auxWindowKey(PROJECT, 'w1')]]);
        expect(shell.posted).toEqual([
            { to: auxWindowKey(PROJECT, 'w1'), message: { type: 'ready' } },
            { to: auxWindowKey(PROJECT, 'w1'), message: { type: 'show', viewId: 'b' } }
        ]);
    });

    test('opens nothing of an auxiliary window a person closed, whose views are its own to show again', async () => {
        const shell = fakeShell(['w1']);
        writeAuxViews(auxWindowKey(PROJECT, 'w1'), ['b']);
        writeClientLocal(localStorage, 'local', localIdOf('p1', 'w1'), side('b'));
        open(shell, ['a', 'b'], side('a'));
        stop = startMainWindow();
        await settleAll();
        shell.alive = [];
        shell.closed(auxWindowKey(PROJECT, 'w1'));

        expect(standing()).toEqual(['a']);
        expect(readClientLocal(localStorage, 'local', localIdOf('p1', 'w1'))).toBeNull();
        expect(readAuxViews()).toEqual({});

        useDocument.getState().setActiveView('b');

        expect(standing()).toEqual(['b']);
        expect(shell.opened).toEqual([]);
    });

    test('finishes the deletions of auxiliary windows that are gone, when the project opens and when a person closes one', async () => {
        const finished: string[][] = [];
        const projects = { finishAuxDeletions: (alive: string[]) => finished.push(alive) };
        const shell = fakeShell(['w1', 'w2']);
        open(shell, ['a'], side('a'));
        useWindow.getState().show({ kind: 'workspace', workspace: { connection: { projects } } as unknown as Workspace });

        try {
            stop = startMainWindow();
            await settleAll();
            shell.closed(auxWindowKey(PROJECT, 'w1'));

            expect(finished).toEqual([['w1', 'w2'], ['w2']]);
        } finally {
            useWindow.getState().show({ kind: 'start' });
        }
    });

    test('keeps what an auxiliary window of a project that is not on screen left, for the next time that project opens', async () => {
        const shell = fakeShell([]);
        writeClientLocal(localStorage, 'local', localIdOf('p2', 'w9'), side('x'));
        open(shell, ['a'], side('a'));
        stop = startMainWindow();
        await settleAll();
        shell.closed(auxWindowKey('local:p2', 'w9'));

        expect(standing()).toEqual(['a']);
        expect(readClientLocal(localStorage, 'local', localIdOf('p2', 'w9'))).not.toBeNull();
    });

    test('hands a view to a new auxiliary window once that window asks for it', async () => {
        const shell = fakeShell([]);
        open(shell, ['a', 'b'], side('a', 'b'));
        stop = startMainWindow();
        await settleAll();

        await moveToNewWindow(['b']);

        expect(standing()).toEqual(['a']);

        const key = String(shell.opened[0]?.[0]);
        shell.message(key, { type: 'ready' });

        expect(shell.posted).toEqual([{ to: key, message: { type: 'give', items: [{ kind: 'view', id: 'b' }] } }]);
    });

    test('keeps a view while the window it is dragged into follows the pointer, and hands it over when the drag ends there', async () => {
        const shell = fakeShell([]);
        open(shell, ['a', 'b'], side('a', 'b'));
        stop = startMainWindow();
        await settleAll();
        startFollowing(['b'], [{ kind: 'view', id: 'b' }]);
        await settleAll();
        const key = String(shell.drags[0]?.[1]);

        expect(shell.drags).toEqual([['start', key, false]]);
        expect(standing()).toEqual(['a', 'b']);

        shell.message(key, { type: 'ready' });

        expect(shell.posted).toEqual([{ to: key, message: { type: 'wait', items: [{ kind: 'view', id: 'b' }] } }]);

        await endFollowing(true);

        expect(shell.drags.at(-1)).toEqual(['end', key, true]);
        expect(standing()).toEqual(['a']);
        expect(shell.posted.at(-1)).toEqual({ to: key, message: { type: 'give', items: [{ kind: 'view', id: 'b' }] } });
    });

    test('keeps a view whose drag ended anywhere else, and has the window that followed it closed', async () => {
        const shell = fakeShell([]);
        open(shell, ['a', 'b'], side('a', 'b'));
        stop = startMainWindow();
        await settleAll();
        startFollowing(['b'], [{ kind: 'view', id: 'b' }]);
        await settleAll();
        await endFollowing(false);

        expect(shell.drags.at(-1)).toEqual(['end', String(shell.drags[0]?.[1]), false]);
        expect(standing()).toEqual(['a', 'b']);
        expect(shell.posted).toEqual([]);
    });

    test('puts a view an auxiliary window gave back in its grid, before the list of who has what says so', async () => {
        const shell = fakeShell(['w1']);
        writeAuxViews(auxWindowKey(PROJECT, 'w1'), ['b']);
        open(shell, ['a', 'b'], side('a'));
        stop = startMainWindow();
        await settleAll();
        shell.message(auxWindowKey(PROJECT, 'w1'), { type: 'give', items: [{ kind: 'view', id: 'b' }] });

        expect(standing()).toEqual(['a', 'b']);
    });

    test('keeps a view given to a project in the back until the window shows that project, whatever else changes meanwhile', async () => {
        const aux = auxWindowKey(PROJECT, 'w1');
        const shell = fakeShell(['w1']);
        open(shell, ['a', 'b'], side('a'));
        useProject.getState().setCurrent({ projectId: 'p2', name: 'P2' } as ProjectSummary, 1, 'local');
        stop = startMainWindow();
        await settleAll();
        shell.message(aux, { type: 'give', items: [{ kind: 'view', id: 'b' }] });
        useProject.getState().setSwitching(true);

        expect(standing()).toEqual(['a']);

        useProject.getState().setCurrent({ projectId: 'p1', name: 'P' } as ProjectSummary, 1, 'local');

        expect(standing()).toEqual(['a', 'b']);
        expect(shell.posted.filter(({ to }) => to === aux)).toEqual([{ to: aux, message: { type: 'took', ids: ['b'] } }]);
    });

    test('drops what a closed auxiliary window of a project in the back asked', async () => {
        const aux = auxWindowKey(PROJECT, 'w1');
        const shell = fakeShell(['w1']);
        open(shell, ['a', 'b'], side('a'));
        useProject.getState().setCurrent({ projectId: 'p2', name: 'P2' } as ProjectSummary, 1, 'local');
        stop = startMainWindow();
        await settleAll();
        shell.message(aux, { type: 'give', items: [{ kind: 'view', id: 'b' }] });
        shell.alive = [];
        shell.closed(aux);
        useProject.getState().setCurrent({ projectId: 'p1', name: 'P' } as ProjectSummary, 1, 'local');

        expect(standing()).toEqual(['a']);
    });

    test('lets go of a view another window took out of a drag', async () => {
        const shell = fakeShell(['w1']);
        open(shell, ['a', 'b'], side('a', 'b'));
        stop = startMainWindow();
        await settleAll();
        shell.message(auxWindowKey(PROJECT, 'w1'), { type: 'took', ids: ['b'] });

        expect(standing()).toEqual(['a']);
    });

    test('runs a command once when it arrives twice, and again when a person asks for it again', async () => {
        const aux = auxWindowKey(PROJECT, 'w1');
        const shell = fakeShell(['w1']);
        const ran: string[] = [];
        provideCommandRelay({ placeOf: () => 'relayed', relay: (id) => void ran.push(id) });
        open(shell, ['a'], side('a'));
        stop = startMainWindow();
        await settleAll();
        shell.posted.length = 0;
        shell.message(aux, { type: 'run', id: 'one', command: 'settings' });
        shell.message(aux, { type: 'run', id: 'one', command: 'settings' });

        expect(ran).toEqual(['settings']);
        expect(shell.posted.map(({ message }) => message)).toEqual([
            { type: 'ran', id: 'one' },
            { type: 'ran', id: 'one' }
        ]);

        shell.message(aux, { type: 'run', id: 'two', command: 'settings' });

        expect(ran).toEqual(['settings', 'settings']);
    });

    test('takes over the deletion an auxiliary window left as it went, and an Undo opens that window again', async () => {
        const aux = auxWindowKey(PROJECT, 'w1');
        const shell = fakeShell(['w1']);
        writeAuxViews(aux, ['b']);
        open(shell, ['a', 'b'], side('a'));
        const stored = followStorage();
        stop = startMainWindow();
        await settleAll();

        addHandedDeletion(PROJECT, { viewId: 'b', aux: 'w1' });
        stored();
        writeAuxViews(aux, null);
        shell.alive = [];
        shell.closed(aux);
        await settleAll();

        expect(trash()).toEqual(['b']);
        expect(standing()).toEqual(['a']);
        expect(useToasts.getState().toasts.map(({ id }) => id)).toEqual(['deleted-view-b']);

        undoLatestDeletion(useDocument);

        expect(useDocument.getState().views.map(({ id }) => id)).toEqual(['a', 'b']);
        expect(standing()).toEqual(['a']);
        expect(shell.opened.map(([key]) => key)).toEqual([aux]);

        shell.message(aux, { type: 'ready' });

        expect(shell.posted.at(-1)).toEqual({ to: aux, message: { type: 'give', items: [{ kind: 'view', id: 'b' }] } });
    });

    test('finds a deletion left while it was closed, and shows the view itself when no window opened for its Undo', async () => {
        const shell = fakeShell([]);
        addHandedDeletion(PROJECT, { viewId: 'b', aux: 'w1' });
        addHandedDeletion(PROJECT, { viewId: 'gone', aux: 'w2' });
        open(shell, ['a', 'b'], side('a'));
        stop = startMainWindow();
        await settleAll();

        expect(trash()).toEqual(['b']);
        expect(readHandedDeletions(PROJECT)).toEqual([]);

        undoLatestDeletion(useDocument);
        useDocument.getState().setActiveView('b');

        expect(standing()).toEqual(['b']);
    });

    test('waits with a deletion for a view that is not in its document yet', async () => {
        const shell = fakeShell(['w1']);
        open(shell, ['a'], side('a'));
        const stored = followStorage();
        stop = startMainWindow();
        await settleAll();
        addHandedDeletion(PROJECT, { viewId: 'b', aux: 'w1' });
        stored();

        expect(trash()).toEqual([]);

        useDocument.getState().applyMerge([canvasOf('a'), canvasOf('b')], {}, [], {});

        expect(trash()).toEqual(['b']);
    });

    test('answers no window of another project', async () => {
        const shell = fakeShell([]);
        open(shell, ['a', 'b'], side('a', 'b'));
        stop = startMainWindow();
        await settleAll();
        shell.message(auxWindowKey('local:p2', 'w1'), { type: 'took', ids: ['b'] });

        expect(standing()).toEqual(['a', 'b']);
    });
});

describe('an auxiliary window', () => {
    const own = auxWindowKey(PROJECT, 'w1');

    test('asks the windows of its project for its views, shows what it is given and says which views it has', async () => {
        const shell = fakeShell(['w1', 'w2']);
        setAuxWindowId('w1');
        open(shell, ['a', 'b'], { activeViewId: null, views: {}, emptyLayout: true });
        let closed = 0;
        stop = startAuxWindow({ close: () => (closed += 1) });
        await settleAll();

        expect(shell.posted).toEqual([
            { to: PROJECT, message: { type: 'ready' } },
            { to: auxWindowKey(PROJECT, 'w2'), message: { type: 'ready' } }
        ]);

        shell.message(PROJECT, { type: 'give', items: [{ kind: 'view', id: 'b' }] });
        shell.message(auxWindowKey(PROJECT, 'w2'), { type: 'none' });

        expect(standing()).toEqual(['b']);
        expect(readAuxViews()).toEqual({ [own]: ['b'] });
        expect(closed).toBe(0);
    });

    test('shows the view of the drag that opened it at once, and names it as its own only once the drag gave it', async () => {
        const shell = fakeShell(['w1', 'w2']);
        setAuxWindowId('w1');
        open(shell, ['a', 'b'], { activeViewId: null, views: {}, emptyLayout: true });
        let closed = 0;
        stop = startAuxWindow({ close: () => (closed += 1) });
        await settleAll();
        shell.message(PROJECT, { type: 'wait', items: [{ kind: 'view', id: 'b' }] });
        shell.message(auxWindowKey(PROJECT, 'w2'), { type: 'none' });

        expect(closed).toBe(0);
        expect(standing()).toEqual(['b']);
        expect(readAuxViews()).toEqual({ [own]: [] });

        shell.message(PROJECT, { type: 'give', items: [{ kind: 'view', id: 'b' }] });

        expect(standing()).toEqual(['b']);
        expect(readAuxViews()).toEqual({ [own]: ['b'] });
    });

    test('goes when no window has views for it', async () => {
        const shell = fakeShell(['w1']);
        setAuxWindowId('w1');
        open(shell, ['a'], { activeViewId: null, views: {}, emptyLayout: true });
        let closed = 0;
        stop = startAuxWindow({ close: () => (closed += 1) });
        await settleAll();
        shell.message(PROJECT, { type: 'none' });

        expect(closed).toBe(1);
    });

    test('goes with its last view, and is no longer named as having any', async () => {
        const shell = fakeShell(['w1']);
        setAuxWindowId('w1');
        open(shell, ['a', 'b'], side('b'));
        let closed = 0;
        stop = startAuxWindow({ close: () => (closed += 1) });
        await settleAll();

        expect(readAuxViews()).toEqual({ [own]: ['b'] });

        useDocument.getState().closeViewTab('b');

        expect(closed).toBe(1);
        expect(readAuxViews()).toEqual({});
    });

    test('shows no view it was not handed, and sends a person who asks for one to the window that has the project', async () => {
        const shell = fakeShell(['w1']);
        setAuxWindowId('w1');
        open(shell, ['a', 'b'], side('b'));
        stop = startAuxWindow({ close: () => undefined });
        await settleAll();
        useDocument.getState().setActiveView('a');

        expect(standing()).toEqual(['b']);
        expect(shell.opened).toEqual([[PROJECT, 'a']]);
    });

    test('keeps a view it moves to the main window until that window took it, and gives it again to one that was still loading', async () => {
        const give = { to: PROJECT, message: { type: 'give' as const, items: [{ kind: 'view' as const, id: 'b' }] } };
        const shell = fakeShell(['w1']);
        setAuxWindowId('w1');
        open(shell, ['a', 'b'], side('b'));
        let closed = 0;
        stop = startAuxWindow({ close: () => (closed += 1) });
        await settleAll();

        await moveToMainWindow(['b']);

        expect(shell.opened).toEqual([[PROJECT]]);
        expect(shell.posted).toEqual([give]);
        expect(standing()).toEqual(['b']);

        shell.message(PROJECT, { type: 'ready' });

        expect(shell.posted).toEqual([give, give]);

        shell.message(PROJECT, { type: 'took', ids: ['b'] });

        expect(standing()).toEqual([]);
        expect(closed).toBe(1);

        shell.message(PROJECT, { type: 'ready' });

        expect(shell.posted).toEqual([give, give]);
    });

    test('leaves a command again to a main window that was still loading, until that window ran it', async () => {
        const shell = fakeShell(['w1']);
        setAuxWindowId('w1');
        open(shell, ['a', 'b'], side('b'));
        stop = startAuxWindow({ close: () => undefined });
        await settleAll();
        AUX_COMMAND_RELAY.relay('settings');
        AUX_COMMAND_RELAY.relay('settings');
        const [first, second] = shell.posted;

        expect(first).toMatchObject({ to: PROJECT, message: { type: 'run', command: 'settings' } });

        shell.message(PROJECT, { type: 'ready' });

        expect(shell.posted).toEqual([first!, second!, first!, second!]);

        shell.message(PROJECT, { type: 'ran', id: (first!.message as { id: string }).id });
        shell.message(PROJECT, { type: 'ready' });

        expect(shell.posted.slice(4)).toEqual([second!]);
    });

    test('runs the commands about its grid itself and leaves the ones about the project to the window that has it', async () => {
        const shell = fakeShell(['w1']);
        setAuxWindowId('w1');
        open(shell, ['a', 'b'], side('b'));
        stop = startAuxWindow({ close: () => undefined });
        await settleAll();

        expect(commandPlace('split-right')).toBe('here');
        expect(commandPlace('palette')).toBe('here');
        expect(commandPlace('usage')).toBe('relayed');
        expect(commandPlace('settings')).toBe('relayed');
        expect(commandPlace('sidebar')).toBe('dropped');
    });
});

test('a drop in this window ends its drag, also when the dragged tab left the page and says nothing', () => {
    const shell = fakeShell([]);
    open(shell, ['a', 'b'], side('a', 'b'));
    const host = new EventTarget();
    stop = watchDragOut(host as Window);
    carryToWindows({ setData: () => undefined } as unknown as DataTransfer, 'b', false);
    host.dispatchEvent(new Event('drop'));
    host.dispatchEvent(Object.assign(new Event('dragleave'), { relatedTarget: null }));

    expect(shell.drags).toEqual([]);
});

describe('windowDragType', () => {
    test('names the project in lowercase, so a window of another project never takes the drag', () => {
        expect(windowDragType('local:P1')).toBe(windowDragType('local:P1').toLowerCase());
        expect(windowDragType('local:P1')).not.toBe(windowDragType('local:p1'));
    });
});

describe('closing a project that has auxiliary windows', () => {
    const own = auxWindowKey(PROJECT, 'w1');
    let stopAnswering: () => void = () => undefined;

    afterEach(() => {
        stopAnswering();
        stopAnswering = () => undefined;
        useWindow.getState().show({ kind: 'start' });
        useToasts.setState({ toasts: [] });
    });

    /* The window that closes the project, with the shell telling it of each window that goes. */
    function closing(shell: FakeShell): void {
        writeAuxViews(own, ['b']);
        open(shell, ['a'], side('a'));
        useProject.getState().setCurrent(null, 0, null);
    }

    test('waits for the window to save, then for it to be gone, also from a window that shows another project', async () => {
        const shell = fakeShell(['w1']);
        const steps: string[] = [];
        closing(shell);
        stopAnswering = answerToLeave(PROJECT, 'w1', async (step) => {
            steps.push(step);

            if (step === 'leave') {
                shell.alive = [];
                shell.changed();
            }

            return true;
        });

        expect(await auxWindowsOf(PROJECT).save()).toBe(true);
        expect(readAuxViews()).toEqual({ [own]: ['b'] });
        expect(await auxWindowsOf(PROJECT).leave()).toBe(true);
        expect(steps).toEqual(['save', 'leave']);
        expect(readAuxViews()).toEqual({});
        expect(shell.opened).toEqual([]);
    });

    test.each(['save', 'leave'] as const)('a window that cannot %s keeps the project, and comes to the front', async (step) => {
        const shell = fakeShell(['w1']);
        closing(shell);
        stopAnswering = answerToLeave(PROJECT, 'w1', async () => false);

        expect(await auxWindowsOf(PROJECT)[step]()).toBe(false);
        expect(shell.opened).toEqual([[own]]);
        expect(readAuxViews()).toEqual({ [own]: ['b'] });
        expect(useToasts.getState().toasts).toMatchObject([{ kind: 'error', title: 'The project is still open in another window' }]);
    });

    test('windows that cannot be listed keep the project, and it says so', async () => {
        const shell = fakeShell(['w1']);
        shell.bridge.auxWindows = () => Promise.reject(new Error('The shell did not answer'));
        closing(shell);

        expect(await auxWindowsOf(PROJECT).save()).toBe(false);
        expect(useToasts.getState().toasts).toMatchObject([{ kind: 'error', title: 'The project is still open in another window' }]);
    });

    test('a window that says nothing keeps the project', async () => {
        jest.useFakeTimers();

        try {
            const shell = fakeShell(['w1']);
            closing(shell);
            const saved = auxWindowsOf(PROJECT).save();
            await Promise.resolve();
            await Promise.resolve();
            jest.advanceTimersByTime(10_000);

            expect(await saved).toBe(false);
            expect(shell.opened).toEqual([[own]]);
        } finally {
            jest.useRealTimers();
        }
    });

    test('an auxiliary window whose own edits cannot be saved stays, and one whose edits are saved goes', async () => {
        const shell = fakeShell(['w1']);
        const saves = { fail: true };
        const save = (): Promise<void> => (saves.fail ? Promise.reject(new Error('The disk is full')) : Promise.resolve());
        const projects = {
            saveForLeaving: save,
            leave: save,
            dispose: () => undefined
        };
        const kept = { dispose: () => undefined };
        setAuxWindowId('w1');
        open(shell, ['a', 'b'], side('b'));
        useWindow.getState().show({
            kind: 'workspace',
            workspace: { connection: { endpointId: 'local', projects, drawings: kept, diagrams: kept, dispose: () => undefined } } as unknown as Workspace
        });
        let closed = 0;
        stop = startAuxWindow({
            close: () => {
                closed += 1;
                shell.alive = [];
                shell.changed();
            }
        });
        await settleAll();

        expect(await auxWindowsOf(PROJECT).leave()).toBe(false);
        expect(closed).toBe(0);
        expect(useToasts.getState().toasts.some((toast) => toast.description === 'The disk is full')).toBe(true);

        saves.fail = false;
        expect(await auxWindowsOf(PROJECT).leave()).toBe(true);
        expect(closed).toBe(1);
    });
});
