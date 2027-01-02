import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { RequestMap } from '@ruimte/contracts';
import type { CloseAnswer, DesktopBridge } from '@ruimte/desktop-bridge';
import { act } from 'react';
import { useLeaveConflict } from '@/project/leave-conflict';
import { closeProject, openProject } from '@/project/open';
import { startWindowClosing } from '@/project/window-closing';
import { NO_TABS, useWindowTabs } from '@/project/window-tabs';
import { endTabDrag, goHome, moveToNewWindow, tearOutTab } from '@/project/windows';
import { useDocument } from '@/state/document';
import { liveDrawing } from '@/state/drawing';
import { useProject } from '@/state/project';
import { useToasts } from '@/state/toasts';
import { TransportError } from '@/transport-api/transport';
import { workspaceIsLive } from '@/workspace/connections';
import { windowWorkspace } from '@/workspace/window';
import { until } from '../../testing/dom';
import { installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { FAKE_PROJECT, openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const ENDPOINT_ID = 'fake-machine';
const HERE = `${ENDPOINT_ID}:${FAKE_PROJECT.projectId}`;
const NEXT = { ...FAKE_PROJECT, projectId: 'project-next', name: 'Next', folder: '/work/next' };
const SKETCH = { kind: 'drawing', id: 'drawing-sketch', name: 'Sketch' } as const;
const BOX = { kind: 'rect', id: 'box', x: 0, y: 0, w: 100, h: 60, stroke: 'ink', strokeWidth: 2, seed: 1 } as const;
const CONFLICT = { version: 3, rev: 9, name: 'Atlas', color: '#000', views: [] } as const;

let machine: FakeMachine;
let workspace: FakeWorkspace;

beforeEach(async () => {
    machine = new FakeMachine();
    machine.answer('drawing.open', () => ({ document: { version: 1 as const, rev: 3, elements: [] } }));
    machine.answer('project.save', ({ baseRev }) => ({ rev: baseRev + 1 }));
    await openSketch();
});

afterEach(() => {
    workspace.close();
    removeDesktop();
    useWindowTabs.setState({ tabs: NO_TABS });
    useLeaveConflict.setState({ answer: null });
    useToasts.setState({ toasts: [] });
    // A deletion that was not saved is remembered for the next open.
    localStorage.clear();
});

async function openSketch(): Promise<void> {
    workspace = await openFakeWorkspace(machine, { views: [SKETCH] }, { activeViewId: SKETCH.id, views: {} });
    machine.answer('project.open', answerOpen);
    await until(() => liveDrawing(SKETCH.id)?.rev === 3);
}

class FillingStorage {
    full = false;
    private readonly values = new Map<string, string>();

    getItem(key: string): string | null {
        return this.values.get(key) ?? null;
    }

    setItem(key: string, value: string): void {
        if (this.full) {
            throw new DOMException('Full', 'QuotaExceededError');
        }

        this.values.set(key, value);
    }

    removeItem(key: string): void {
        this.values.delete(key);
    }
}

function answerOpen(payload: RequestMap['project.open']['payload']): RequestMap['project.open']['result'] {
    const summary = 'projectId' in payload && payload.projectId === NEXT.projectId ? NEXT : FAKE_PROJECT;

    return {
        summary,
        document: { version: 3, rev: 1, name: summary.name, color: summary.color, views: [] },
        local: { activeViewId: null, views: {} }
    };
}

function installShell(move: NonNullable<DesktopBridge['moveToNewWindow']>): void {
    installDesktop({ claimWindow: async () => true, moveToNewWindow: move });
}

function shownProject(): string | undefined {
    return useProject.getState().current?.projectId;
}

function refuse(): never {
    throw new TransportError('internal', 'Disk full');
}

test('a move that cannot save the project keeps it here with the edit, and gives the reason', async () => {
    const asked: unknown[][] = [];
    installShell(async (...args) => asked.push(args) > 0);
    machine.answer('project.save', refuse);
    useDocument.getState().renameView(SKETCH.id, 'Renamed');

    expect(await moveToNewWindow()).toBe(false);
    expect(asked).toEqual([]);
    expect(workspaceIsLive()).toBe(true);
    expect(useDocument.getState().views[0]?.name).toBe('Renamed');
    expect(useToasts.getState().toasts).toMatchObject([{ title: 'Could not save the project', description: 'Disk full' }]);
});

test.each([
    ['the move', () => moveToNewWindow()],
    ['dragging its tab out', () => tearOutTab(HERE, { x: 10, y: 10 }, 80)]
] as const)('a deleted view that can still come back lands before %s, which stays when that cannot be saved', async (_way, move) => {
    const asked: unknown[][] = [];
    const take = async (...args: unknown[]): Promise<boolean> => asked.push(args) > 0;
    installDesktop({ claimWindow: async () => true, moveToNewWindow: take, tabDrag: take });
    machine.answer('project.save', refuse);
    useDocument.getState().trashView(SKETCH.id);

    expect(await move()).toBe(false);
    expect(asked).toEqual([]);
    expect(machine.requests('project.save')).toMatchObject([{ content: { views: [] } }]);
    expect(workspaceIsLive()).toBe(true);
});

test('an edit made while the shell decides is saved after it refused the move, also with a full storage', async () => {
    // The project client keeps the storage it was built with, so that one has to fill up under it.
    const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')!;
    const storage = new FillingStorage();
    workspace.close();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
    await openSketch();
    const answer = Promise.withResolvers<boolean>();
    let asked = false;
    installShell(() => {
        asked = true;

        return answer.promise;
    });
    const moving = moveToNewWindow();
    await until(() => asked);

    try {
        storage.full = true;
        useDocument.getState().renameView(SKETCH.id, 'Late');
        answer.resolve(false);
        expect(await moving).toBe(false);
        expect(workspaceIsLive()).toBe(true);
        await windowWorkspace()!.connection.projects.flush();
        expect(machine.requests('project.save').at(-1)?.content.views).toMatchObject([{ name: 'Late' }]);
    } finally {
        workspace.close();
        Object.defineProperty(globalThis, 'localStorage', before);
    }
});

test('a move with a conflict asks once, also when the window goes on to the tab beside it', async () => {
    installShell(async () => true);
    useWindowTabs.setState({ tabs: { keys: [HERE, `${ENDPOINT_ID}:${NEXT.projectId}`], active: HERE } });
    useProject.getState().setConflict({ ...CONFLICT, views: [] });
    const moving = moveToNewWindow();
    await until(() => useLeaveConflict.getState().answer !== null);
    useLeaveConflict.getState().answer!(true);

    expect(await moving).toBe(true);
    expect(useLeaveConflict.getState().answer).toBeNull();
    expect(shownProject()).toBe(NEXT.projectId);
});

test('a switch goes through once the person leaves the conflict, and saves none of its edits', async () => {
    useDocument.getState().renameView(SKETCH.id, 'Dropped');
    useProject.getState().setConflict({ ...CONFLICT, views: [] });
    const switching = openProject(ENDPOINT_ID, NEXT.projectId);
    await until(() => useLeaveConflict.getState().answer !== null);
    useLeaveConflict.getState().answer!(true);

    expect(await switching).toBe('done');
    expect(shownProject()).toBe(NEXT.projectId);
    expect(machine.requests('project.save')).toEqual([]);
});

test.each([
    ['closing', closeProject],
    ['going Home', goHome],
    ['a move', () => moveToNewWindow()]
] as const)('a drawing the machine refuses is sent once on %s', async (_way, leave) => {
    installShell(async () => true);
    machine.answer('drawing.save', refuse);
    await act(async () => liveDrawing(SKETCH.id)!.addElement(BOX));

    await leave();
    expect(machine.requests('drawing.save')).toHaveLength(1);
});

test('a window dragged by its only tab keeps a project that cannot be saved, and gives the reason', async () => {
    const asked: string[] = [];
    installDesktop({ claimWindow: async () => true, tabDrag: async (phase) => asked.push(phase) > 0 });
    machine.answer('project.save', refuse);
    useDocument.getState().renameView(SKETCH.id, 'Renamed');
    await endTabDrag(HERE, true);

    expect(asked).toEqual(['cancel']);
    expect(useToasts.getState().toasts).toMatchObject([{ title: 'Could not save the project', description: 'Disk full' }]);
});

test('a move waits for the retry of a drawing that a newer stroke already started', async () => {
    const asked: unknown[][] = [];
    const first = Promise.withResolvers<never>();
    const retry = Promise.withResolvers<never>();
    installShell(async (...args) => asked.push(args) > 0);
    machine.answer('drawing.save', () => (machine.requests('drawing.save').length === 1 ? first : retry).promise);
    const { drawings } = windowWorkspace()!.connection;
    await act(async () => liveDrawing(SKETCH.id)!.addElement(BOX));
    void drawings.flush();
    liveDrawing(SKETCH.id)!.addElement({ ...BOX, id: 'later' });
    // What the timer of that stroke does while the first save is still out.
    void drawings.flush();
    const moving = moveToNewWindow();
    first.reject(new TransportError('internal', 'Disk full'));
    await until(() => machine.requests('drawing.save').length === 2);
    await until(() => true);
    retry.reject(new TransportError('internal', 'Disk full'));

    expect(await moving).toBe(false);
    expect(asked).toEqual([]);
});

test('a drawing the machine refuses keeps the project here, also with a newer stroke waiting for its save', async () => {
    const asked: unknown[][] = [];
    const refused = Promise.withResolvers<never>();
    installShell(async (...args) => asked.push(args) > 0);
    machine.answer('drawing.save', () => refused.promise);
    await act(async () => liveDrawing(SKETCH.id)!.addElement(BOX));
    const moving = moveToNewWindow();
    await until(() => machine.requests('drawing.save').length === 1);
    liveDrawing(SKETCH.id)!.addElement({ ...BOX, id: 'later' });
    refused.reject(new TransportError('internal', 'Disk full'));

    expect(await moving).toBe(false);
    expect(asked).toEqual([]);
    expect(machine.requests('drawing.save')).toHaveLength(1);
    expect(liveDrawing(SKETCH.id)!.elements).toHaveLength(2);
});

describe('a window that closes', () => {
    let answers: CloseAnswer[];
    let close: () => void;
    let expire: () => void;
    let stop: () => void;

    beforeEach(() => {
        answers = [];
        installDesktop({
            onWindowClosing: (listener) => {
                close = listener;

                return () => undefined;
            },
            answerWindowClosing: (answer) => void answers.push(answer)
        });
        stop = startWindowClosing((run) => {
            expire = run;

            return () => undefined;
        });
    });

    afterEach(() => stop());

    test('goes at once with nothing to save', async () => {
        close();
        await until(() => answers.length > 1);

        expect(answers).toEqual(['ready', 'close']);
        expect(machine.requests('project.save')).toEqual([]);
    });

    test('waits for the last save of the project and of a drawing', async () => {
        const project = Promise.withResolvers<{ rev: number }>();
        const drawing = Promise.withResolvers<{ rev: number }>();
        machine.answer('project.save', () => project.promise);
        machine.answer('drawing.save', () => drawing.promise);
        useDocument.getState().renameView(SKETCH.id, 'Renamed');
        await act(async () => liveDrawing(SKETCH.id)!.addElement(BOX));
        close();
        await until(() => machine.requests('drawing.save').length === 1);
        drawing.resolve({ rev: 4 });
        await until(() => machine.requests('project.save').length === 1);
        expect(answers).toEqual(['ready']);

        project.resolve({ rev: 2 });
        await until(() => answers.length > 1);
        expect(answers).toEqual(['ready', 'close']);
    });

    test.each([
        ['the machine refuses the save', false, 'stay'],
        ['the save takes too long', true, 'close']
    ] as const)('asks the person when %s', async (_why, slow, outcome) => {
        machine.answer('project.save', slow ? () => Promise.withResolvers<never>().promise : refuse);
        useDocument.getState().renameView(SKETCH.id, 'Renamed');
        close();
        await until(() => machine.requests('project.save').length === 1);

        if (slow) {
            expire();
        }

        await until(() => useLeaveConflict.getState().answer !== null);
        expect(useLeaveConflict.getState().reason).toBe('unsaved');
        expect(answers).toEqual(['ready', 'asking']);

        useLeaveConflict.getState().answer!(outcome === 'close');
        await until(() => answers.length > 2);
        expect(answers.at(-1)).toBe(outcome);
        expect(workspaceIsLive()).toBe(true);
    });
});
