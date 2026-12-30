import { afterEach, describe, expect, test } from 'bun:test';
import type { ProjectSummary } from '@ruimte/contracts';
import { useProject } from '@/state/project';
import { useSettings } from '@/state/settings';
import { useToasts } from '@/state/toasts';
import type { Workspace } from '@/workspace/connections';
import { useWindow } from '@/workspace/window';
import { showProject } from '../../testing/show-project';
import { DROPS_NOTHING, useLeaveConflict } from './leave-conflict';
import { NO_TABS, startWindowTabs, useWindowTabs, type TabsShell } from './window-tabs';
import { closeProjectOn, goHome, moveToNewWindow, startWindowDrag, tearOutTab, wantsNewWindow, type MoveDeps, type TearOutDeps } from './windows';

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
            hasProject: () => true,
            confirm: async () => DROPS_NOTHING,
            flush: async () => {
                steps.push('flush');
            },
            leave: async () => {
                steps.push('leave');
            },
            toStart: () => {
                steps.push('start');
            },
            shownKey: () => 'local:a',
            showTab: async (key) => {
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
        expect(steps).toEqual(['flush', 'move', 'show local:b']);
        expect(useWindowTabs.getState().tabs.keys).toEqual(['local:b']);
    });

    test('writes what is on screen, hands the project over, and only then lets go of it', async () => {
        const { deps, steps } = spyMove();
        expect(await moveToNewWindow(deps)).toBe(true);
        expect(steps).toEqual(['flush', 'move', 'leave', 'start']);
    });

    test('a shell that did not hand it over leaves the window as it was', async () => {
        const { deps, steps } = spyMove({
            shell: {
                moveToNewWindow: async () => {
                    steps.push('move');
                    return false;
                }
            }
        });
        expect(await moveToNewWindow(deps)).toBe(false);
        expect(steps).toEqual(['flush', 'move']);
    });

    test('staying with a conflict moves nothing', async () => {
        const { deps, steps } = spyMove({ confirm: async () => null });
        expect(await moveToNewWindow(deps)).toBe(false);
        expect(steps).toEqual([]);
    });

    test('a save that fails keeps the project in this window and says why', async () => {
        const { deps, steps } = spyMove({
            flush: () => {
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
            flush: async ({ dropsConflict }) => void dropped.push(dropsConflict),
            leave: async ({ dropsConflict }) => void dropped.push(dropsConflict),
            showTab: async (_key, leaving) => void dropped.push(leaving.dropsConflict())
        });
        expect(await moveToNewWindow(deps)).toBe(true);
        expect(steps).toEqual(['move', 'start']);
        useWindowTabs.setState({ tabs: { keys: ['local:a', 'local:b'], active: 'local:a' } });
        expect(await moveToNewWindow(deps)).toBe(true);
        expect(dropped).toEqual([true, true, true, true]);
    });

    test('a conflict that comes up while the last edits are saved keeps the project here, which its own banner says', async () => {
        const { deps, steps } = spyMove({
            flush: () => {
                useProject.setState({ conflict: { rev: 2 } as ReturnType<typeof useProject.getState>['conflict'] });
                return Promise.reject(new Error('conflict'));
            }
        });
        expect(await moveToNewWindow(deps)).toBe(false);
        expect(steps).toEqual([]);
        expect(useToasts.getState().toasts).toEqual([]);
    });

    test('a window dragged by its only tab stays put while an edit cannot be saved', async () => {
        const started: string[] = [];
        const shell = { tabDrag: async (phase: string) => started.push(phase) > 0 };
        expect(await startWindowDrag('local:a', { x: 1, y: 1 }, { shell, flush: () => Promise.reject(new Error('The disk is full')) })).toBe(false);
        expect(started).toEqual([]);
        expect(useToasts.getState().toasts).toMatchObject([{ kind: 'error', description: 'The disk is full' }]);

        expect(await startWindowDrag('local:a', { x: 1, y: 1 }, { shell, flush: async () => undefined })).toBe(true);
        expect(started).toEqual(['start']);
    });

    test('nothing moves from the start screen or without a shell that keeps windows', async () => {
        expect(await moveToNewWindow(spyMove({ hasProject: () => false }).deps)).toBe(false);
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
        const { deps, steps } = spyMove({ shownKey: () => shownKey });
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
        expect(steps).toEqual(['flush', 'show local:a']);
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
        ['an edit cannot be saved', { flush: () => Promise.reject(new Error('The disk is full')) }, 1],
        ['the person stays with a conflict', { confirm: async () => null }, 0]
    ] as [string, Partial<Pick<MoveDeps, 'confirm' | 'flush'>>, number][])('the tab on screen comes back when %s', async (_case, over, toasts) => {
        const shell = windowShell('local:b');
        await windowWith(['a', 'b'], shell);
        const { deps } = spyTearOut(shell.shell, 'local:b');
        expect(await tearOutTab('local:b', { x: 10, y: 10 }, 80, { ...deps, ...over })).toBe(false);
        expect(shell.heard.some((line) => line.startsWith('start'))).toBe(false);
        expect(useWindowTabs.getState().tabs).toEqual({ keys: ['local:a', 'local:b'], active: 'local:b' });
        expect(useToasts.getState().toasts).toHaveLength(toasts);
    });

    test('nothing tears out without a shell that follows the pointer', async () => {
        await windowWith(['a', 'b'], windowShell('local:b'));
        const { deps } = spyTearOut(null, 'local:b');
        expect(await tearOutTab('local:a', { x: 10, y: 10 }, 80, deps)).toBe(false);
        expect(useWindowTabs.getState().tabs.keys).toEqual(['local:a', 'local:b']);
    });
});

describe('closing the project on screen', () => {
    const previousNavigation = useSettings.getState().projectNavigation;

    afterEach(() => {
        useLeaveConflict.setState({ answer: null });
        useProject.setState({ conflict: null });
        useToasts.setState({ toasts: [] });
        useSettings.setState({ projectNavigation: previousNavigation });
        showProject(null);
    });

    function showWithConflict(steps: string[], over: { flush?(): Promise<void> } = {}): ProjectSummary {
        useSettings.setState({ projectNavigation: 'switcher' });
        showProject('a');
        const projects = {
            flush: async () => undefined,
            closeProject: async (options?: { dropsConflict?: boolean }) => {
                if (options?.dropsConflict !== true && useProject.getState().conflict !== null) {
                    throw new Error('conflict');
                }
                steps.push('close');
                showProject(null);
            },
            ...over
        };
        const saved = { flush: async () => undefined };
        const connection = { projects, drawings: saved, diagrams: saved };
        useWindow.setState({ content: { kind: 'workspace', workspace: { connection } as unknown as Workspace } });
        useProject.setState({ conflict: { rev: 2 } as ReturnType<typeof useProject.getState>['conflict'] });
        return useProject.getState().current!;
    }

    test('a person who stays with a save conflict keeps the project and its auxiliary windows', async () => {
        const steps: string[] = [];
        const closing = closeProjectOn('local', showWithConflict(steps), async () => void steps.push('let go'));
        useLeaveConflict.getState().answer!(false);
        expect(await closing).toBe(false);
        expect(steps).toEqual([]);
    });

    test('a person who leaves the conflict is asked once, and the auxiliary windows go before the project', async () => {
        const steps: string[] = [];
        const closing = closeProjectOn('local', showWithConflict(steps), async () => void steps.push('let go'));
        useLeaveConflict.getState().answer!(true);
        expect(await closing).toBe(true);
        expect(steps).toEqual(['let go', 'close']);
    });

    test('a conflict that comes up after the answer keeps the project open', async () => {
        const steps: string[] = [];
        const summary = showWithConflict(steps);
        const { conflict } = useProject.getState();
        const closing = closeProjectOn('local', summary, async () => {
            useProject.setState({ conflict: null });
            useProject.setState({ conflict });
        });
        useLeaveConflict.getState().answer!(true);
        expect(await closing).toBe(false);
        expect(steps).toEqual([]);
        expect(useProject.getState().current?.projectId).toBe('a');
    });

    test('a save that fails keeps the project and its auxiliary windows, and says why', async () => {
        const steps: string[] = [];
        const summary = showWithConflict(steps, { flush: () => Promise.reject(new Error('The disk is full')) });
        useProject.setState({ conflict: null });
        expect(await closeProjectOn('local', summary, async () => void steps.push('let go'))).toBe(false);
        expect(steps).toEqual([]);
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
    const kept = { dispose: () => undefined };

    /* A workspace whose project leaves as `leave` says; what a disposed connection lets go of does nothing here. */
    function showLeaving(leave: (options?: { dropsConflict?: boolean }) => Promise<void>): void {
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
        showLeaving(async (options) => {
            if (options?.dropsConflict !== true) {
                throw new Error('conflict');
            }
        });
        useProject.setState({ conflict });
        const going = goHome();
        useLeaveConflict.getState().answer!(true);

        expect(await going).toBe(true);
        expect(onHome()).toBe(true);
    });

    test('stays and says why when a drawing can be kept nowhere, also after the person left a conflict of the project', async () => {
        showLeaving(() => Promise.reject(new Error('No room for the drawing')));
        useProject.setState({ conflict });
        const going = goHome();
        useLeaveConflict.getState().answer!(true);

        expect(await going).toBe(false);
        expect(onHome()).toBe(false);
        expect(useToasts.getState().toasts).toMatchObject([{ kind: 'error', description: 'No room for the drawing' }]);
    });

    test('leaves the window alone when another project opened while the last edits were saved', async () => {
        const saved = Promise.withResolvers<void>();
        showLeaving(() => saved.promise);
        const going = goHome();
        showProject('b');
        saved.resolve();

        expect(await going).toBe(false);
        expect(useProject.getState().current?.projectId).toBe('b');
        expect(useProject.getState().switching).toBe(false);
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
