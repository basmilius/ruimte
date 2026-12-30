import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import type { ProjectSummary } from '@ruimte/contracts';
import { DROPS_NOTHING, type LeaveAnswer, useProject } from '@/state/project';
import { useSettings } from '@/state/settings';
import { textDrafts } from '@/state/text-drafts';
import { useToasts } from '@/state/toasts';
import { dismissClose, useUnsavedClose } from '@/state/unsaved-close';
import { holdWindowNext, workspaceIsLive, type Departure, type Workspace } from '@/workspace/connections';
import { useWindow } from '@/workspace/window';
import { settleAll, turnOver } from '../../testing/settle';
import { showProject } from '../../testing/show-project';
import type { AuxWindowsOf } from './leave';
import { useLeaveConflict } from './leave-conflict';
import { projectSwitch, switchRun, type SwitchDeps } from './open';
import { NO_TABS, startWindowTabs, useWindowTabs, type TabsShell } from './window-tabs';
import { closeProjectOn, endTabDrag, goHome, moveToNewWindow, startWindowDrag, tearOutTab, wantsNewWindow, type MoveDeps, type TearOutDeps } from './windows';

/* A project on screen, as an exit finds it. */
function departureOf(key: string, over: Partial<Departure> = {}): Departure {
    return { key, workspace: {} as Workspace, hold: () => () => undefined, ...over };
}

/* A client of a workspace on screen that has nothing to let go of. */
const kept = { dispose: () => undefined };

function spyMove(over: Partial<MoveDeps> = {}): { deps: Partial<MoveDeps>; steps: string[] } {
    const steps: string[] = [];
    return {
        steps,
        deps: {
            shell: {
                moveToNewWindow: async () => {
                    steps.push('move');
                    return true;
                }
            },
            departing: () => departureOf('local:a'),
            confirm: async () => DROPS_NOTHING,
            leave: async () => {
                steps.push('leave');
            },
            toStart: () => {
                steps.push('start');
            },
            show: async (key) => {
                steps.push(`show ${key}`);
            },
            ...over
        }
    };
}

describe('moving the project to a new window', () => {
    afterEach(() => {
        useWindowTabs.setState({ tabs: NO_TABS });
        useProject.setState({ conflict: null, error: null });
        useToasts.setState({ toasts: [] });
    });

    test('with tabs the window goes on to the tab beside it, and the moved one leaves its tabs', async () => {
        useWindowTabs.setState({ tabs: { keys: ['local:a', 'local:b'], active: 'local:a' } });
        const { deps, steps } = spyMove();
        expect(await moveToNewWindow(deps)).toBe(true);
        expect(steps).toEqual(['leave', 'move', 'show local:b']);
        expect(useWindowTabs.getState().tabs.keys).toEqual(['local:b']);
    });

    test('saves and lets go of the project before the other window gets it', async () => {
        const { deps, steps } = spyMove();
        expect(await moveToNewWindow(deps)).toBe(true);
        expect(steps).toEqual(['leave', 'move', 'start']);
    });

    test('a project the shell did not hand over opens here again', async () => {
        useWindowTabs.setState({ tabs: { keys: ['local:a', 'local:b'], active: 'local:a' } });
        const { deps, steps } = spyMove({
            shell: {
                moveToNewWindow: async () => {
                    steps.push('move');
                    return false;
                }
            }
        });
        expect(await moveToNewWindow(deps)).toBe(false);
        expect(steps).toEqual(['leave', 'move', 'show local:a']);
        expect(useWindowTabs.getState().tabs.keys).toEqual(['local:a', 'local:b']);
    });

    test('a project that left the screen while the person answered does not move', async () => {
        const { deps, steps } = spyMove({ departing: () => departureOf('local:a', { hold: () => null }) });
        expect(await moveToNewWindow(deps)).toBe(false);
        expect(steps).toEqual([]);
    });

    test('staying with a conflict moves nothing', async () => {
        const { deps, steps } = spyMove({ confirm: async () => null });
        expect(await moveToNewWindow(deps)).toBe(false);
        expect(steps).toEqual([]);
    });

    test('a save that fails keeps the project in this window and says why', async () => {
        const { deps, steps } = spyMove({
            leave: () => {
                useProject.setState({ error: 'The disk is full' });
                return Promise.reject(new Error('Could not save the project'));
            }
        });
        expect(await moveToNewWindow(deps)).toBe(false);
        expect(steps).toEqual([]);
        expect(useToasts.getState().toasts).toMatchObject([{ kind: 'error', title: 'Could not save the project', description: 'The disk is full' }]);
    });

    test('the edits of a conflict the person leaves behind do not hold the move, and nobody is asked again', async () => {
        const dropped: boolean[] = [];
        const { deps, steps } = spyMove({
            confirm: async () => ({ dropsConflict: () => true }),
            leave: async (leaving) => void dropped.push(leaving.dropsConflict())
        });
        expect(await moveToNewWindow(deps)).toBe(true);
        expect(steps).toEqual(['move', 'start']);
        expect(dropped).toEqual([true]);
    });

    test('a conflict that comes up while the last edits are saved keeps the project here, which its own banner says', async () => {
        const { deps, steps } = spyMove({
            leave: () => {
                useProject.setState({ conflict: { rev: 2 } as ReturnType<typeof useProject.getState>['conflict'] });
                return Promise.reject(new Error('conflict'));
            }
        });
        expect(await moveToNewWindow(deps)).toBe(false);
        expect(steps).toEqual([]);
        expect(useToasts.getState().toasts).toEqual([]);
    });

    test('a window let go over another one takes the project back when its last edits cannot be saved', async () => {
        const phases: string[] = [];
        const shell = { tabDrag: async (phase: string) => phases.push(phase) > 0 };
        await startWindowDrag('local:a', { x: 1, y: 1 }, { shell, departing: () => departureOf('local:a'), save: async () => undefined });
        await endTabDrag('local:a', true, { shell, departing: () => departureOf('local:a'), save: () => Promise.reject(new Error('The disk is full')) });
        expect(phases).toEqual(['start', 'cancel']);
        expect(useToasts.getState().toasts).toMatchObject([{ kind: 'error', description: 'The disk is full' }]);

        await startWindowDrag('local:a', { x: 1, y: 1 }, { shell, departing: () => departureOf('local:a'), save: async () => undefined });
        await endTabDrag('local:a', true, { shell, departing: () => departureOf('local:a'), save: async () => undefined });
        expect(phases).toEqual(['start', 'cancel', 'start', 'end']);
    });

    test('a window dragged by its only tab stays put while an edit cannot be saved', async () => {
        const started: string[] = [];
        const shell = { tabDrag: async (phase: string) => started.push(phase) > 0 };
        expect(
            await startWindowDrag(
                'local:a',
                { x: 1, y: 1 },
                { shell, departing: () => departureOf('local:a'), save: () => Promise.reject(new Error('The disk is full')) }
            )
        ).toBe(false);
        expect(started).toEqual([]);
        expect(useToasts.getState().toasts).toMatchObject([{ kind: 'error', description: 'The disk is full' }]);

        expect(await startWindowDrag('local:a', { x: 1, y: 1 }, { shell, departing: () => departureOf('local:a'), save: async () => undefined })).toBe(true);
        expect(started).toEqual(['start']);
    });

    test('nothing moves from the start screen or without a shell that keeps windows', async () => {
        expect(await moveToNewWindow(spyMove({ departing: () => null }).deps)).toBe(false);
        expect(await moveToNewWindow(spyMove({ shell: null }).deps)).toBe(false);
        expect(await moveToNewWindow(spyMove({ shell: {} }).deps)).toBe(false);
    });
});

/*
 * The shell's side of a window as it stands: it detaches only a project the window shows or keeps,
 * and hears both over one channel, in the order the page sent them.
 */
function windowShell(shown: string, refuse = false): TabsShell & Pick<TearOutDeps, 'shell'> & { heard: string[] } {
    const heard: string[] = [];
    let kept: string[] = [];
    const shell = {
        heard,
        holdTabs: async (keys: string[]) => {
            heard.push(`hold ${keys.join(' ')}`);
            kept = [...keys];
            return keys;
        },
        tabDrag: async (phase: 'start' | 'end', key: string) => {
            const has = key === shown || kept.includes(key);
            heard.push(`${phase} ${key} ${has && !refuse ? 'detached' : 'refused'}`);
            kept = kept.filter((one) => one !== key);
            return has && !refuse;
        }
    };
    return { ...shell, shell };
}

describe('tearing a tab out of the window', () => {
    let stop: (() => void) | null = null;
    const previousNavigation = useSettings.getState().projectNavigation;

    afterEach(() => {
        stop?.();
        stop = null;
        showProject(null);
        useToasts.setState({ toasts: [] });
        useSettings.setState({ projectNavigation: previousNavigation });
    });

    async function windowWith(projects: string[], shell: TabsShell): Promise<void> {
        useSettings.setState({ projectNavigation: 'tabs' });
        stop = startWindowTabs({
            place: null,
            shell: () => shell,
            open: () => undefined,
            switches: { busy: () => false, subscribe: () => () => undefined }
        });
        for (const project of projects) {
            showProject(project);
        }
        await Promise.resolve();
    }

    function spyTearOut(shell: TearOutDeps['shell'], shownKey: string): { deps: Partial<TearOutDeps>; steps: string[] } {
        const { deps, steps } = spyMove({ departing: () => departureOf(shownKey) });
        return { deps: { ...deps, shell }, steps };
    }

    test('a tab in the back goes into a window of its own, and the window keeps showing its project', async () => {
        const shell = windowShell('local:b');
        await windowWith(['a', 'b'], shell);
        const { deps, steps } = spyTearOut(shell.shell, 'local:b');
        expect(await tearOutTab('local:a', { x: 10, y: 10 }, 80, deps)).toBe(true);
        expect(shell.heard.at(-1)).toBe('start local:a detached');
        expect(steps).toEqual([]);
        expect(useWindowTabs.getState().tabs).toEqual({ keys: ['local:b'], active: 'local:b' });
    });

    test('the tab on screen goes with what it shows, and the window goes on to the tab beside it', async () => {
        const shell = windowShell('local:b');
        await windowWith(['a', 'b'], shell);
        const { deps, steps } = spyTearOut(shell.shell, 'local:b');
        expect(await tearOutTab('local:b', { x: 10, y: 10 }, 80, deps)).toBe(true);
        expect(shell.heard.at(-1)).toBe('start local:b detached');
        expect(steps).toEqual(['leave', 'show local:a']);
        expect(useWindowTabs.getState().tabs.keys).toEqual(['local:a']);
    });

    test('a tab the shell does not detach comes back where it was', async () => {
        const shell = windowShell('local:b', true);
        await windowWith(['a', 'b'], shell);
        const { deps, steps } = spyTearOut(shell.shell, 'local:b');
        expect(await tearOutTab('local:a', { x: 10, y: 10 }, 80, deps)).toBe(false);
        expect(steps).toEqual([]);
        expect(useWindowTabs.getState().tabs).toEqual({ keys: ['local:a', 'local:b'], active: 'local:b' });
        expect(shell.heard.at(-1)).toBe('hold local:a local:b');
    });

    test.each([
        ['an edit cannot be saved', { leave: () => Promise.reject(new Error('The disk is full')) }, 1],
        ['the person stays with a conflict', { confirm: async () => null }, 0]
    ] as [string, Partial<Pick<MoveDeps, 'confirm' | 'leave'>>, number][])('the tab on screen comes back when %s', async (_case, over, toasts) => {
        const shell = windowShell('local:b');
        await windowWith(['a', 'b'], shell);
        const { deps } = spyTearOut(shell.shell, 'local:b');
        expect(await tearOutTab('local:b', { x: 10, y: 10 }, 80, { ...deps, ...over })).toBe(false);
        expect(shell.heard.some((line) => line.startsWith('start'))).toBe(false);
        expect(useWindowTabs.getState().tabs).toEqual({ keys: ['local:a', 'local:b'], active: 'local:b' });
        expect(useToasts.getState().toasts).toHaveLength(toasts);
    });

    test('a tab in the back stays while its text is kept nowhere and the person goes on editing', async () => {
        const shell = windowShell('local:b');
        await windowWith(['a', 'b'], shell);
        const { deps } = spyTearOut(shell.shell, 'local:b');
        const unkept = spyOn(textDrafts, 'unkept').mockImplementation((project) => (project === 'local:a' ? [{ endpointId: 'local', paths: ['/a.ts'] }] : []));
        const unsaved = spyOn(textDrafts, 'isUnsaved').mockReturnValue(true);
        const saves = spyOn(textDrafts, 'save').mockResolvedValue(false);

        try {
            const tearing = tearOutTab('local:a', { x: 10, y: 10 }, 80, deps);
            await settleAll();
            expect(useUnsavedClose.getState().pending?.paths).toEqual(['/a.ts']);
            dismissClose();
            expect(await tearing).toBe(false);
            expect(shell.heard.some((line) => line.startsWith('start'))).toBe(false);
            expect(useWindowTabs.getState().tabs.keys).toEqual(['local:a', 'local:b']);
        } finally {
            unkept.mockRestore();
            unsaved.mockRestore();
            saves.mockRestore();
        }
    });

    test('nothing tears out without a shell that follows the pointer', async () => {
        await windowWith(['a', 'b'], windowShell('local:b'));
        const { deps } = spyTearOut(null, 'local:b');
        expect(await tearOutTab('local:a', { x: 10, y: 10 }, 80, deps)).toBe(false);
        expect(useWindowTabs.getState().tabs.keys).toEqual(['local:a', 'local:b']);
    });
});

describe('closing the project on screen', () => {
    const scope = globalThis as unknown as { window?: unknown };
    const before = scope.window;
    const steps: string[] = [];
    const previousNavigation = useSettings.getState().projectNavigation;

    afterEach(() => {
        steps.length = 0;
        useLeaveConflict.setState({ answer: null });
        useProject.setState({ conflict: null });
        useToasts.setState({ toasts: [] });
        useSettings.setState({ projectNavigation: previousNavigation });
        showProject(null);
        scope.window = before;
    });

    /* Auxiliary windows that note each step, and refuse the one given. */
    function auxWindows(steps: string[], refuses?: keyof AuxWindowsOf): AuxWindowsOf {
        const step = (name: keyof AuxWindowsOf) => async (): Promise<boolean> => {
            steps.push(`aux ${name}`);

            return name !== refuses;
        };

        return { save: step('save'), leave: step('leave') };
    }

    function showWithConflict(steps: string[], over: { saveForLeaving?(): Promise<void>; closeProject?(): Promise<void> } = {}): ProjectSummary {
        useSettings.setState({ projectNavigation: 'switcher' });
        showProject('a');
        const projects = {
            saveForLeaving: async () => void steps.push('save'),
            closeProject: async (leaving?: LeaveAnswer) => {
                if (leaving?.dropsConflict() !== true && useProject.getState().conflict !== null) {
                    throw new Error('conflict');
                }
                steps.push('close');
                showProject(null);
            },
            dispose: () => undefined,
            ...over
        };
        const connection = { endpointId: 'local', projects, drawings: kept, diagrams: kept };
        useWindow.setState({ content: { kind: 'workspace', workspace: { connection } as unknown as Workspace } });
        useProject.setState({ conflict: { rev: 2 } as ReturnType<typeof useProject.getState>['conflict'] });
        return useProject.getState().current!;
    }

    test('a person who stays with a save conflict keeps the project and its auxiliary windows', async () => {
        const closing = closeProjectOn('local', showWithConflict(steps), auxWindows(steps));
        await turnOver();
        useLeaveConflict.getState().answer!(false);
        expect(await closing).toBe(false);
        expect(steps).toEqual(['aux save']);
    });

    test('a person who leaves the conflict is asked once, and the auxiliary windows go before the project', async () => {
        const closing = closeProjectOn('local', showWithConflict(steps), auxWindows(steps));
        await turnOver();
        useLeaveConflict.getState().answer!(true);
        expect(await closing).toBe(true);
        expect(steps).toEqual(['aux save', 'save', 'aux leave', 'close']);
    });

    test.each([
        ['save', ['aux save']],
        ['leave', ['aux save', 'save', 'aux leave']]
    ] as const)('an auxiliary window that cannot %s keeps the project open', async (refuses, expected) => {
        const summary = showWithConflict(steps);
        useProject.setState({ conflict: null });
        expect(await closeProjectOn('local', summary, auxWindows(steps, refuses))).toBe(false);
        expect(steps).toEqual([...expected]);
        expect(useProject.getState().current?.projectId).toBe('a');
    });

    test('a conflict that comes up after the answer keeps the project open', async () => {
        const summary = showWithConflict(steps);
        const { conflict } = useProject.getState();
        const aux = auxWindows(steps);
        const closing = closeProjectOn('local', summary, {
            ...aux,
            leave: () => {
                useProject.setState({ conflict: null });
                useProject.setState({ conflict });

                return aux.leave();
            }
        });
        await turnOver();
        useLeaveConflict.getState().answer!(true);
        expect(await closing).toBe(false);
        expect(steps).toEqual(['aux save', 'save', 'aux leave']);
        expect(useProject.getState().current?.projectId).toBe('a');
    });

    test('a project picked while the machine closes this one keeps the window', async () => {
        scope.window = { ruimteDesktop: { closeWindowIfOthers: async () => steps.push('close window') > 0 } };
        const closed = Promise.withResolvers<void>();
        const summary = showWithConflict(steps, { closeProject: () => closed.promise });
        useProject.setState({ conflict: null });
        const closing = closeProjectOn('local', summary, auxWindows(steps));
        await settleAll();
        const opened = Promise.withResolvers<void>();
        const picked = projectSwitch.start({ endpointId: 'local', summary: null, folder: null }, () => ({
            steps: () => opened.promise,
            back: async () => undefined
        }));
        closed.resolve();
        expect(await closing).toBe(true);
        expect(steps).not.toContain('close window');
        opened.resolve();
        expect(await picked).toBe('done');
    });

    test('text the storage has no room for is asked about before its window goes with the project', async () => {
        const summary = showWithConflict(steps);
        useProject.setState({ conflict: null });
        const unkept = spyOn(textDrafts, 'unkept').mockReturnValue([{ endpointId: 'local', paths: ['/a.ts'] }]);
        const unsaved = spyOn(textDrafts, 'isUnsaved').mockReturnValue(true);
        const saves = spyOn(textDrafts, 'save').mockResolvedValue(false);

        try {
            const closing = closeProjectOn('local', summary, auxWindows(steps));
            await settleAll();
            expect(useUnsavedClose.getState().pending?.paths).toEqual(['/a.ts']);
            dismissClose();
            expect(await closing).toBe(false);
            expect(steps).toEqual(['aux save']);
        } finally {
            unkept.mockRestore();
            unsaved.mockRestore();
            saves.mockRestore();
        }
    });

    test('a save that fails keeps the project and its auxiliary windows, and says why', async () => {
        const summary = showWithConflict(steps, { saveForLeaving: () => Promise.reject(new Error('The disk is full')) });
        useProject.setState({ conflict: null });
        expect(await closeProjectOn('local', summary, auxWindows(steps))).toBe(false);
        expect(steps).toEqual(['aux save']);
        expect(useToasts.getState().toasts).toMatchObject([{ kind: 'error', description: 'The disk is full' }]);
    });
});

describe('going Home', () => {
    afterEach(() => {
        useLeaveConflict.setState({ answer: null });
        useProject.setState({ conflict: null });
        useToasts.setState({ toasts: [] });
        showProject(null);
    });

    const conflict = { rev: 2 } as ReturnType<typeof useProject.getState>['conflict'];
    /* A workspace whose project leaves as `leave` says; what a disposed connection lets go of does nothing here. */
    function showLeaving(leave: (leaving?: LeaveAnswer) => Promise<void>): void {
        showProject('a');
        const connection = {
            endpointId: 'local',
            projects: { leave, dispose: () => undefined },
            drawings: kept,
            diagrams: kept,
            dispose: () => undefined
        };
        useWindow.setState({ content: { kind: 'workspace', workspace: { connection } as unknown as Workspace } });
    }

    function onHome(): boolean {
        return useWindow.getState().content.kind === 'start';
    }

    test('keeps the project on screen and says so when its last edits could not be saved', async () => {
        showLeaving(() => Promise.reject(new Error('The disk is full')));

        expect(await goHome()).toBe(false);
        expect(onHome()).toBe(false);
        expect(useToasts.getState().toasts).toMatchObject([{ kind: 'error', title: 'Could not save the project', description: 'The disk is full' }]);
    });

    test('stays for a conflict that comes up while the last edits are saved, which its own dialog says', async () => {
        showLeaving(async () => {
            useProject.setState({ conflict });
            throw new Error('conflict');
        });

        expect(await goHome()).toBe(false);
        expect(onHome()).toBe(false);
        expect(useToasts.getState().toasts).toEqual([]);
    });

    test('goes once the person leaves a conflict, whose edits cannot be saved', async () => {
        showLeaving(async (leaving) => {
            if (leaving?.dropsConflict() !== true) {
                throw new Error('conflict');
            }
        });
        useProject.setState({ conflict });
        const going = goHome();
        await turnOver();
        useLeaveConflict.getState().answer!(true);

        expect(await going).toBe(true);
        expect(onHome()).toBe(true);
    });

    test('stays and says why when a drawing can be kept nowhere, also after the person left a conflict of the project', async () => {
        showLeaving(() => Promise.reject(new Error('No room for the drawing')));
        useProject.setState({ conflict });
        const going = goHome();
        await turnOver();
        useLeaveConflict.getState().answer!(true);

        expect(await going).toBe(false);
        expect(onHome()).toBe(false);
        expect(useToasts.getState().toasts).toMatchObject([{ kind: 'error', description: 'No room for the drawing' }]);
    });

    test('a project picked while the last edits are saved waits for that, and then opens', async () => {
        const saved = Promise.withResolvers<void>();
        const steps: string[] = [];
        showLeaving(async () => {
            await saved.promise;
            steps.push('left');
        });
        const going = goHome();
        await turnOver();
        const deps: SwitchDeps = {
            ensure: async (endpointId) => endpointId,
            current: () => null,
            live: workspaceIsLive,
            hold: holdWindowNext,
            leave: async () => undefined,
            claim: async () => steps.push(`claim from ${useWindow.getState().content.kind}`) > 0,
            enter: async (_endpointId, request) => showProject('projectId' in request ? request.projectId : null),
            toStart: () => undefined
        };
        const picked = projectSwitch.start({ endpointId: 'local', summary: null, folder: null }, () =>
            switchRun({ kind: 'project', endpointId: 'local', projectId: 'b' }, deps)
        );
        await turnOver();
        expect(steps).toEqual([]);
        saved.resolve();

        expect(await going).toBe(true);
        expect(await picked).toBe('done');
        expect(steps).toEqual(['left', 'claim from start']);
        expect(useProject.getState().current?.projectId).toBe('b');
        expect(useToasts.getState().toasts).toEqual([]);
    });
});

describe('wantsNewWindow', () => {
    const shell = { openWindow: () => undefined };

    test('is Cmd on macOS and Ctrl elsewhere', () => {
        expect(wantsNewWindow({ metaKey: true, ctrlKey: false }, true, shell)).toBe(true);
        expect(wantsNewWindow({ metaKey: false, ctrlKey: true }, true, shell)).toBe(false);
        expect(wantsNewWindow({ metaKey: false, ctrlKey: true }, false, shell)).toBe(true);
        expect(wantsNewWindow({ metaKey: true, ctrlKey: false }, false, shell)).toBe(false);
    });

    test('is never true where no shell opens windows', () => {
        expect(wantsNewWindow({ metaKey: true, ctrlKey: true }, true, null)).toBe(false);
    });
});
