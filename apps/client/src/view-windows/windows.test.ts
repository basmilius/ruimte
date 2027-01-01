import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import type { ProjectDocument, ProjectLocal, ProjectSummary } from '@ruimte/contracts';
import { auxWindowKey } from '@ruimte/desktop-bridge';
import { localIdOf, readClientLocal, writeClientLocal } from '@/clients/project/client-local';
import { commandPlace, provideCommandRelay } from '@/commands/behavior';
import type { DesktopBridge } from '@/desktop/bridge';
import { cellViewIds, viewIdsIn } from '@/layout/split';
import { undoLatestDeletion } from '@/project/view-trash';
import { startWindowClosing } from '@/project/window-closing';
import { closeCellGuarded } from '@/state/cell-close';
import { useDesignChat } from '@/state/design-chat';
import { useDocument } from '@/state/document';
import { openTab, useFiles } from '@/state/files';
import { useProject } from '@/state/project';
import { closeTabGuarded, closeTabsAround } from '@/state/tab-close';
import { textDrafts } from '@/state/text-drafts';
import { useToasts } from '@/state/toasts';
import { handDeletionElsewhere } from '@/state/view-homes';
import { setAuxWindowId } from '@/state/window-target';
import { usePromptFront } from '@/surface/canvas/prompt-stack';
import type { Workspace } from '@/workspace/connections';
import { useWindow } from '@/workspace/window';
import { closingShell } from '../../testing/closing-shell';
import { memoryStorage } from '../../testing/memory-storage';
import { canvasOf } from '../../testing/project-fixtures';
import { settleAll } from '../../testing/settle';
import { AUX_COMMAND_RELAY } from './aux-commands';
import { startAuxWindow } from './aux-window';
import { carryToWindows, watchDragOut, windowDragType } from './drag';
import { addHandedDeletion, readHandedDeletions } from './handed-deletions';
import { startMainWindow } from './main-window';
import type { WindowMessage } from './messages';
import { usePendingViews } from './pending-views';
import { readAuxViews, writeAuxViews } from './registry';
import { endFollowing, grant, moveToMainWindow, moveToNewWindow, startFollowing } from './windows';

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
    /* How often the page closed itself. */
    gone: number;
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
        gone: 0,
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
    scope.window = {
        ruimteDesktop: shell.bridge,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        close: () => void (shell.gone += 1)
    };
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

    test('takes over the deletions and the drafts of auxiliary windows that are gone, when the project opens and when a person closes one', async () => {
        const finished: string[][] = [];
        const drafts: string[][] = [];
        const projects = {
            finishAuxDeletions: (alive: string[]) => finished.push(alive),
            takeAuxDrafts: async (alive: string[]) => {
                drafts.push(alive);

                return false;
            }
        };
        const shell = fakeShell(['w1', 'w2']);
        open(shell, ['a'], side('a'));
        useWindow.getState().show({ kind: 'workspace', workspace: { connection: { projects } } as unknown as Workspace });

        try {
            stop = startMainWindow();
            await settleAll();
            shell.closed(auxWindowKey(PROJECT, 'w1'));

            expect(finished).toEqual([['w1', 'w2'], ['w2']]);
            expect(drafts).toEqual([['w1', 'w2'], ['w2']]);
        } finally {
            useWindow.getState().show({ kind: 'start' });
        }
    });

    test('asks for a draft that is newer than this window again once the window moved on, and no more after that', async () => {
        const drafts: string[][] = [];
        const answers = [true, false];
        const projects = {
            finishAuxDeletions: () => undefined,
            takeAuxDrafts: async (alive: string[]) => {
                drafts.push(alive);

                return answers.shift() ?? false;
            }
        };
        const shell = fakeShell(['w1']);
        open(shell, ['a'], side('a'));
        useWindow.getState().show({ kind: 'workspace', workspace: { connection: { projects } } as unknown as Workspace });

        try {
            stop = startMainWindow();
            await settleAll();
            useProject.getState().setDirty(true);
            await settleAll();
            expect(drafts).toEqual([['w1']]);

            // A window that opened meanwhile is read from the shell again, and keeps its draft.
            shell.alive = ['w1', 'w2'];
            useProject.getState().setRev(2);
            await settleAll();
            useProject.getState().setRev(3);
            await settleAll();
            expect(drafts).toEqual([['w1'], ['w1', 'w2']]);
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

    test('puts an Undo in a window of its own when the auxiliary window of the deletion stayed open', async () => {
        const shell = fakeShell(['w1']);
        open(shell, ['a', 'b'], side('a'));
        const stored = followStorage();
        stop = startMainWindow();
        await settleAll();
        addHandedDeletion(PROJECT, { viewId: 'b', aux: 'w1' });
        stored();
        undoLatestDeletion(useDocument);
        const key = String(shell.opened[0]?.[0]);
        expect(key).not.toBe(auxWindowKey(PROJECT, 'w1'));

        shell.message(key, { type: 'ready' });
        expect(shell.posted.at(-1)).toEqual({ to: key, message: { type: 'give', items: [{ kind: 'view', id: 'b' }] } });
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

    test('shows a design it is asked for on the chat that comes along', async () => {
        const shell = fakeShell(['w1']);
        setAuxWindowId('w1');
        open(shell, ['a', 'b'], side('a', 'b'));
        const chats = ['draft', 'newest'].map((id) => ({ id, name: id, node: {} }));
        useDocument.setState({ views: [canvasOf('a'), { kind: 'design', id: 'b', name: 'Landing', path: 'landing', node: {}, chats }] });
        stop = startAuxWindow({ close: () => undefined });
        await settleAll();
        shell.message(PROJECT, { type: 'show', viewId: 'b', nodeId: 'draft' });

        expect(useDocument.getState().activeViewId).toBe('b');
        expect(useDesignChat.getState().picked).toEqual({ b: 'draft' });
        useDesignChat.setState({ picked: {}, listing: {} });
    });

    test('brings the card of the agent it is asked for to the front of its canvas', async () => {
        const shell = fakeShell(['w1']);
        setAuxWindowId('w1');
        open(shell, ['a', 'b'], side('a', 'b'));
        stop = startAuxWindow({ close: () => undefined });
        await settleAll();
        shell.message(PROJECT, { type: 'show', viewId: 'b' });
        expect(usePromptFront.getState().request).toBeNull();

        shell.message(PROJECT, { type: 'show', viewId: 'b', nodeId: 'reviewer' });
        expect(usePromptFront.getState().request?.nodeId).toBe('reviewer');
        usePromptFront.setState({ request: null });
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

    describe('with text that is kept nowhere', () => {
        const NOTES = '/p/notes.md';

        let lost: ReturnType<typeof spyOn<typeof textDrafts, 'lostWithPage'>>;
        let save: ReturnType<typeof spyOn<typeof textDrafts, 'save'>>;
        let closing: ReturnType<typeof closingShell>;
        let questions: (typeof closing)['questions'];
        let answers: (typeof closing)['answers'];
        let shell: FakeShell;
        let stopClosing: () => void;

        /* What is typed and fits nowhere from here on. */
        function type(text: string, path = NOTES): void {
            lost.mockReturnValue([{ key: `local:${path}`, path, text }]);
        }

        beforeEach(() => {
            lost = spyOn(textDrafts, 'lostWithPage').mockReturnValue([]);
            save = spyOn(textDrafts, 'save').mockResolvedValue(false);
            closing = closingShell();
            ({ answers, questions } = closing);
            shell = fakeShell(['w1']);
            Object.assign(shell.bridge, closing.bridge);
            setAuxWindowId('w1');
        });

        afterEach(() => {
            stopClosing();
            lost.mockRestore();
            save.mockRestore();
            useFiles.setState({ tabs: [], unsubmitted: {} });
        });

        async function show(...ids: string[]): Promise<void> {
            open(shell, ['a', 'b'], side(...ids));
            stop = startAuxWindow();
            stopClosing = startWindowClosing();
            await settleAll();
        }

        /* A file opened loose, as the only thing in the window. */
        async function showLoose(path: string): Promise<void> {
            await show('b');
            grant([path]);
            useFiles.getState().open(path, 5);
            useDocument.getState().closeViewTab('b');
        }

        async function cancelled(): Promise<void> {
            await settleAll();
            expect(questions).toMatchObject([{ files: ['notes.md'] }]);
            questions[0]!.answer(false);
            await settleAll();
            expect(answers.at(-1)).toBe('stay');
            expect(standing()).toEqual([NOTES]);
        }

        test.each([
            ['its last cell closes', () => closeCellGuarded({ column: 0, cell: 0 })],
            ['its last tab closes', () => closeTabGuarded('b')]
        ] as const)('asks before %s, once, and keeps the view on a Cancel', async (_what, leave) => {
            type('mine');
            await show('b');
            const leaving = leave();
            await settleAll();
            expect(questions).toMatchObject([{ files: ['notes.md'] }]);
            questions[0]!.answer(false);
            await leaving;
            expect(standing()).toEqual(['b']);
            expect(answers).toEqual(['ready']);

            const again = leave();
            await settleAll();
            questions[1]!.answer(true);
            await again;
            await settleAll();
            expect(answers).toEqual(['ready', 'close']);
            expect(questions).toHaveLength(2);
            expect(closing.closed).toBe(1);
        });

        test('asks once about a move to the main window, only when that took the view and this window goes', async () => {
            type('mine');
            await show('b');
            await moveToMainWindow(['b']);
            expect(questions).toEqual([]);

            // The main window can hold the view for good, and then this window closes with it.
            closing.close();
            await settleAll();
            expect(questions).toHaveLength(1);
            questions[0]!.answer(false);
            await settleAll();
            expect(standing()).toEqual(['b']);

            shell.message(PROJECT, { type: 'took', ids: ['b'] });
            await settleAll();
            expect(questions).toHaveLength(2);
            questions[1]!.answer(true);
            await settleAll();
            expect(closing.closed).toBe(1);
        });

        test.each([
            ['while the question is up', false],
            ['after a person kept it empty', true]
        ] as const)('goes with its project %s', async (_when, kept) => {
            // The text of another machine does not come back in this window.
            lost.mockReturnValue([{ key: 'other:/p/notes.md', path: NOTES, text: 'mine' }]);
            await show('b');
            useDocument.getState().closeViewTab('b');
            await settleAll();
            expect(questions).toHaveLength(1);

            if (kept) {
                questions[0]!.answer(false);
                await settleAll();
                expect(standing()).toEqual([]);
            }

            shell.message(PROJECT, { type: 'leave' });
            await settleAll();
            expect(shell.gone).toBe(1);
        });

        test('asks nothing while another view stays', async () => {
            type('mine');
            await show('a', 'b');
            await moveToMainWindow(['b']);
            expect(shell.posted).toHaveLength(1);

            await closeCellGuarded({ column: 0, cell: 0 });
            expect(standing()).toEqual(['b']);
            expect(questions).toEqual([]);
        });

        test('asks about text typed while the main window had not taken its last view yet, and puts the file back on a Cancel', async () => {
            await show('b');
            await moveToMainWindow(['b']);
            type('mine');
            shell.message(PROJECT, { type: 'took', ids: ['b'] });
            await cancelled();
            expect(readAuxViews()).toEqual({ [own]: [] });

            // The file closes as any other last view does.
            type('more');
            useFiles.getState().release(NOTES);
            useDocument.getState().closeViewTab(NOTES);
            await settleAll();
            expect(questions).toHaveLength(2);
        });

        test('asks about text typed in another file while its last cell still saved', async () => {
            const saved = Promise.withResolvers<boolean>();
            const unsaved = spyOn(textDrafts, 'isUnsaved').mockReturnValue(true);
            save.mockReturnValue(saved.promise);
            await showLoose('/p/slow.md');
            const closing = closeCellGuarded({ column: 0, cell: 0 });
            await settleAll();
            type('mine');
            save.mockResolvedValue(false);
            saved.resolve(true);
            await closing;
            unsaved.mockRestore();
            await cancelled();
        });

        test('asks again about text that changed since the person let it go', async () => {
            const saved = Promise.withResolvers<boolean>();
            const unsaved = spyOn(textDrafts, 'isUnsaved').mockReturnValue(true);
            type('mine');
            await showLoose('/p/slow.md');
            const closing = closeCellGuarded({ column: 0, cell: 0 });
            await settleAll();
            save.mockReturnValue(saved.promise);
            questions[0]!.answer(true);
            await settleAll();
            type('mine and more');
            save.mockResolvedValue(false);
            saved.resolve(true);
            await closing;
            unsaved.mockRestore();
            await settleAll();

            expect(questions).toHaveLength(2);
        });

        test('asks when its last loose tab closes without the guards of the grid', async () => {
            type('mine');
            await showLoose('/p/other.md');
            useFiles.getState().close('/p/other.md');
            await cancelled();
        });

        test('asks when a person deletes its last view here', async () => {
            type('mine');
            await show('b');
            expect(handDeletionElsewhere('b')).toBe(true);
            expect(readHandedDeletions(PROJECT)).toEqual([{ viewId: 'b', aux: 'w1' }]);
            await cancelled();
        });

        test('asks when a person deletes its last view in the main window', async () => {
            type('mine');
            await show('b');
            useDocument.getState().applyMerge([canvasOf('a')], {}, [], {});
            await cancelled();
        });

        test('asks once before a group of tabs closes, and keeps them all on a Cancel', async () => {
            type('mine');
            await showLoose('/p/one.md');
            grant(['/p/two.md']);
            useFiles.getState().dropTab(openTab(useFiles.getState(), '/p/two.md'), 5, { column: 0, cell: 0 }, 'center');
            const [first] = useDocument.getState().layout!.columns;
            expect(cellViewIds(first!.cells[0]!)).toEqual(['/p/one.md', '/p/two.md']);
            const closing = closeTabsAround('/p/one.md', 'all');
            await settleAll();
            expect(questions).toHaveLength(1);
            expect(useFiles.getState().tabs).toHaveLength(2);

            questions[0]!.answer(false);
            expect(await closing).toBe(false);
            expect(useFiles.getState().tabs).toHaveLength(2);
        });

        test('asks once when the close is asked for twice', async () => {
            const saved = Promise.withResolvers<boolean>();
            save.mockReturnValue(saved.promise);
            type('mine');
            await show('b');
            const closing = [closeCellGuarded({ column: 0, cell: 0 }), closeCellGuarded({ column: 0, cell: 0 })];
            await settleAll();
            saved.resolve(false);
            await settleAll();
            questions[0]!.answer(true);
            expect(await Promise.all(closing)).toEqual([true, true]);
            await settleAll();

            expect(questions).toHaveLength(1);
            expect(answers.at(-1)).toBe('close');
        });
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
