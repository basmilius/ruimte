import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import type { RequestMap } from '@ruimte/contracts';
import type { CloseAnswer, DesktopBridge } from '@ruimte/desktop-bridge';
import { act } from 'react';
import { desktop } from '@/desktop/bridge';
import { useLeaveConflict } from '@/project/leave-conflict';
import { closeProject, openProject } from '@/project/open';
import { startWindowClosing } from '@/project/window-closing';
import { NO_TABS, useWindowTabs } from '@/project/window-tabs';
import { closeProjectOn, endTabDrag, goHome, moveToNewWindow, tearOutTab } from '@/project/windows';
import { useDocument } from '@/state/document';
import { liveDrawing } from '@/state/drawing';
import { useProject } from '@/state/project';
import { textDrafts } from '@/state/text-drafts';
import { useToasts } from '@/state/toasts';
import { TransportError } from '@/transport-api/transport';
import { showStart, workspaceIsLive } from '@/workspace/connections';
import { windowWorkspace } from '@/workspace/window';
import { closingShell } from '../../testing/closing-shell';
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

const NOTES = '/work/atlas/notes.md';

/* Types in a file while the browser storage takes nothing. Answers how to undo both. */
function typeUnkeptText(): () => void {
    const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')!;
    const storage = new FillingStorage();
    storage.full = true;
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
    textDrafts.open(ENDPOINT_ID, NOTES, { text: 'before', mtime: 1 });
    textDrafts.edit(ENDPOINT_ID, NOTES, 'mine');

    return () => {
        textDrafts.forget(ENDPOINT_ID);
        Object.defineProperty(globalThis, 'localStorage', before);
    };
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

    expect(asked).toEqual(['release', 'cancel']);
    expect(useToasts.getState().toasts).toMatchObject([{ title: 'Could not save the project', description: 'Disk full' }]);
});

test('a window dragged by its only tab stops at the release, before its project is saved', async () => {
    const saved = Promise.withResolvers<{ rev: number }>();
    const asked: string[] = [];
    installDesktop({ claimWindow: async () => true, tabDrag: async (phase) => asked.push(phase) > 0 });
    machine.answer('project.save', () => saved.promise);
    useDocument.getState().renameView(SKETCH.id, 'Renamed');
    const ending = endTabDrag(HERE, true);
    await until(() => machine.requests('project.save').length === 1);
    expect(asked).toEqual(['release']);

    saved.resolve({ rev: 2 });
    await ending;
    expect(asked).toEqual(['release', 'end']);
});

describe('a window dragged by its only tab with text that is kept nowhere', () => {
    let restore: () => void;
    let asked: string[];

    beforeEach(() => {
        restore = typeUnkeptText();
        asked = [];
        installDesktop({ claimWindow: async () => true, tabDrag: async (phase) => asked.push(phase) > 0 });
    });

    afterEach(() => restore());

    test('goes back and says which text it would lose', async () => {
        machine.answer('fs.write', refuse);
        await endTabDrag(HERE, true);

        expect(asked).toEqual(['release', 'cancel']);
        expect(useToasts.getState().toasts).toMatchObject([
            { title: 'Could not move the project', description: 'You would lose your unsaved text in notes.md.' }
        ]);
    });

    test('goes on once the file took the text', async () => {
        machine.answer('fs.write', () => ({ mtime: 2, size: 4 }));
        await endTabDrag(HERE, true);

        expect(asked).toEqual(['release', 'end']);
        expect(useToasts.getState().toasts).toEqual([]);
    });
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
    let shell: ReturnType<typeof closingShell>;
    let close: () => void;
    let expire: () => void;
    let stop: () => void;
    let questions: (typeof shell)['questions'];

    beforeEach(() => {
        shell = closingShell();
        ({ answers, close, questions } = shell);
        installDesktop(shell.bridge);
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

    describe('with text that is kept nowhere', () => {
        let restore: () => void;

        beforeEach(() => {
            restore = typeUnkeptText();
        });

        afterEach(() => restore());

        test('saves it and goes without a question when the file takes it', async () => {
            machine.answer('fs.write', () => ({ mtime: 2, size: 4 }));
            close();
            await until(() => answers.length > 1);

            expect(answers).toEqual(['ready', 'close']);
            expect(questions).toEqual([]);
        });

        test.each([
            ['refuses the text', false, 'stay'],
            ['does not answer', true, 'close']
        ] as const)('asks before it saves anything else when the machine %s', async (_why, slow, outcome) => {
            machine.answer('fs.write', slow ? () => Promise.withResolvers<never>().promise : refuse);
            useDocument.getState().renameView(SKETCH.id, 'Renamed');
            close();

            if (slow) {
                await until(() => machine.requests('fs.write').length === 1);
                expire();
            }

            await until(() => questions.length === 1);
            expect(questions[0]!.files).toEqual(['notes.md']);
            expect(answers).toEqual(['ready', 'asking']);
            expect(machine.requests('project.save')).toEqual([]);

            questions[0]!.answer(outcome === 'close');
            await until(() => answers.length > 2);
            expect(answers.at(-1)).toBe(outcome);
            expect(machine.requests('project.save')).toHaveLength(outcome === 'close' ? 1 : 0);
            expect(textDrafts.draft(ENDPOINT_ID, NOTES)?.text).toBe('mine');
        });

        test('asks on Home as well, where the text of a project it left is still in this window', async () => {
            machine.answer('fs.write', refuse);
            showStart();
            close();
            await until(() => questions.length === 1);
            questions[0]!.answer(false);
            await until(() => answers.length > 2);

            expect(answers.at(-1)).toBe('stay');
        });

        test('stays on a Cancel, also when its project closed while the question stood', async () => {
            machine.answer('fs.write', refuse);
            close();
            await until(() => questions.length === 1);
            await closeProject();
            questions[0]!.answer(false);
            await until(() => answers.length > 2);

            expect(answers.at(-1)).toBe('stay');
        });

        test('asks again for a later project when a recording held the window open after the first one closed', async () => {
            machine.answer('fs.write', refuse);
            shell.recording = true;
            const closing = closeProjectOn(ENDPOINT_ID, FAKE_PROJECT, async () => undefined);
            await until(() => questions.length === 1);
            questions[0]!.answer(true);
            await closing;
            await until(() => answers.at(-1) === 'close');
            expect(questions).toHaveLength(1);
            expect(shell.closed).toBe(0);

            await openProject(ENDPOINT_ID, NEXT.projectId);
            close();
            await until(() => questions.length === 2);
            questions[1]!.answer(false);
            await until(() => answers.at(-1) === 'stay');
        });

        test('asks about text typed while the project was saved', async () => {
            const saved = Promise.withResolvers<{ rev: number }>();
            machine.answer('fs.write', refuse);
            machine.answer('project.save', () => saved.promise);
            useDocument.getState().renameView(SKETCH.id, 'Renamed');
            close();
            await until(() => questions.length === 1);
            questions[0]!.answer(true);
            await until(() => machine.requests('project.save').length === 1);
            textDrafts.edit(ENDPOINT_ID, NOTES, 'mine and more');
            saved.resolve({ rev: 2 });
            await until(() => questions.length === 2 || answers.length > 2);
            expect(questions).toHaveLength(2);

            questions[1]!.answer(false);
            await until(() => answers.at(-1) === 'stay');
        });

        test('takes its yes to a quit back once more is typed, and is asked again before the quit goes on', async () => {
            machine.answer('fs.write', refuse);
            void shell.quit();
            await until(() => questions.length === 1);
            questions[0]!.answer(true);
            await until(() => answers.length > 2);
            textDrafts.edit(ENDPOINT_ID, NOTES, 'mine and more');
            textDrafts.edit(ENDPOINT_ID, NOTES, 'mine and even more');
            expect(answers).toEqual(['ready', 'asking', 'close', 'ready']);

            shell.answerOther('close');
            await until(() => questions.length === 2);
        });

        test('asks again about the same text after another window called the quit off', async () => {
            machine.answer('fs.write', refuse);
            const quitting = shell.quit();
            await until(() => questions.length === 1);
            questions[0]!.answer(true);
            await until(() => answers.at(-1) === 'close');
            shell.answerOther('stay');
            expect(await quitting).toBe(false);

            close();
            await until(() => questions.length === 2);
        });

        test('asks again about the same text after a recording held the close back', async () => {
            machine.answer('fs.write', refuse);
            shell.recording = true;
            close();
            await until(() => questions.length === 1);
            questions[0]!.answer(true);
            await until(() => answers.at(-1) === 'close');
            shell.recording = false;
            close();
            await until(() => questions.length === 2);

            expect(shell.closed).toBe(0);
        });

        describe('and closes with its last project', () => {
            beforeEach(() => machine.answer('fs.write', refuse));

            test('asks before the project goes, and keeps it on a Cancel', async () => {
                const closing = closeProjectOn(ENDPOINT_ID, FAKE_PROJECT, async () => undefined);
                await until(() => questions.length === 1);
                expect(questions).toMatchObject([{ files: ['notes.md'] }]);

                questions[0]!.answer(false);
                expect(await closing).toBe(false);
                expect(shell.closed).toBe(0);
                expect(shownProject()).toBe(FAKE_PROJECT.projectId);
                expect(machine.requests('project.close')).toEqual([]);
                expect(textDrafts.draft(ENDPOINT_ID, NOTES)?.text).toBe('mine');
            });

            test('asks once when the person lets the text go', async () => {
                const closing = closeProjectOn(ENDPOINT_ID, FAKE_PROJECT, async () => undefined);
                await until(() => questions.length === 1);
                questions[0]!.answer(true);
                expect(await closing).toBe(true);
                await until(() => shell.closed === 1);
                expect(answers).toEqual(['ready', 'close']);
                expect(questions).toHaveLength(1);
            });

            test.each([
                ['while the text was saved', false],
                ['while its auxiliary windows closed', true]
            ] as const)('closes only that project when the person went on to another one %s', async (_when, late) => {
                const written = Promise.withResolvers<never>();
                const go = (): Promise<unknown> => openProject(ENDPOINT_ID, NEXT.projectId);
                machine.answer('fs.write', () => written.promise);
                const closing = closeProjectOn(ENDPOINT_ID, FAKE_PROJECT, async () => void (late && (await go())));
                await until(() => machine.requests('fs.write').length === 1);

                if (!late) {
                    await go();
                }

                written.reject(new TransportError('internal', 'Disk full'));

                if (late) {
                    await until(() => questions.length === 1);
                    questions[0]!.answer(true);
                }

                expect(await closing).toBe(true);
                expect(machine.requests('project.close')).toEqual([{ projectId: FAKE_PROJECT.projectId }]);
                expect(shownProject()).toBe(NEXT.projectId);
                expect(questions).toHaveLength(late ? 1 : 0);
                expect(shell.closed).toBe(0);

                // The yes was for a window that did not close.
                close();
                await until(() => questions.length === (late ? 2 : 1));
            });

            test('asks once when the window is closed as well while the text is still saved', async () => {
                const saves = [Promise.withResolvers<boolean>(), Promise.withResolvers<boolean>()];
                let started = 0;
                const save = spyOn(textDrafts, 'save').mockImplementation(() => saves[started++]!.promise);

                try {
                    const closing = closeProjectOn(ENDPOINT_ID, FAKE_PROJECT, async () => undefined);
                    await until(() => started === 1);
                    close();
                    saves[0]!.resolve(false);
                    await until(() => questions.length === 1);
                    questions[0]!.answer(false);
                    expect(await closing).toBe(false);
                    // A save of the second close that ends only now has nothing left to ask.
                    saves[1]!.resolve(false);
                    await until(() => answers.at(-1) === 'stay' || questions.length > 1);
                    expect(answers).toEqual(['ready', 'asking', 'stay']);
                    expect(questions).toHaveLength(1);
                } finally {
                    save.mockRestore();
                }
            });

            test('forgets the yes when a recording holds back a close that a quit already allowed', async () => {
                void shell.quit();
                await until(() => questions.length === 1);
                questions[0]!.answer(true);
                await until(() => answers.at(-1) === 'close');
                shell.recording = true;
                const closing = closeProjectOn(ENDPOINT_ID, FAKE_PROJECT, async () => undefined);
                await until(() => questions.length === 2);
                questions[1]!.answer(true);
                expect(await closing).toBe(true);
                await until(() => true);
                expect(answers).toEqual(['ready', 'asking', 'close']);

                close();
                await until(() => questions.length === 3);
            });

            test('keeps the text when the project could not be closed, and asks at the next try', async () => {
                const { projects } = windowWorkspace()!.connection;
                const failing = spyOn(projects, 'closeProject').mockRejectedValue(new Error('Disk full'));
                const closing = closeProjectOn(ENDPOINT_ID, FAKE_PROJECT, async () => undefined);
                await until(() => questions.length === 1);
                questions[0]!.answer(true);
                expect(await closing.catch(() => 'failed')).toBe('failed');
                failing.mockRestore();
                expect(textDrafts.draft(ENDPOINT_ID, NOTES)?.text).toBe('mine');

                void closeProjectOn(ENDPOINT_ID, FAKE_PROJECT, async () => undefined);
                await until(() => questions.length === 2);
                questions[1]!.answer(false);
            });

            test('gives a quit the answer of the question that is already up', async () => {
                const closing = closeProjectOn(ENDPOINT_ID, FAKE_PROJECT, async () => undefined);
                await until(() => questions.length === 1);
                close();
                await until(() => answers.at(-1) === 'asking');
                questions[0]!.answer(false);
                expect(await closing).toBe(false);
                await until(() => answers.at(-1) === 'stay');

                expect(questions).toHaveLength(1);
            });

            test('asks nothing as the last window, which stays open with the text', async () => {
                Object.assign(desktop()!, { hasOtherWindows: async () => false, closeWindowIfOthers: async () => false });

                expect(await closeProjectOn(ENDPOINT_ID, FAKE_PROJECT, async () => undefined)).toBe(true);
                expect(questions).toEqual([]);
                expect(textDrafts.draft(ENDPOINT_ID, NOTES)?.text).toBe('mine');
            });
        });
    });
});
