import { afterEach, describe, expect, test } from 'bun:test';
import type { ProjectSummary } from '@ruimte/contracts';
import { DROPS_NOTHING, type LeaveAnswer, useProject } from '@/state/project';
import { useSettings } from '@/state/settings';
import { useToasts } from '@/state/toasts';
import type { Workspace } from '@/workspace/connections';
import { useWindow } from '@/workspace/window';
import { showProject } from '../../testing/show-project';
import { useLeaveConflict } from './leave-conflict';
import { NO_TABS, startWindowTabs, useWindowTabs, type TabsShell } from './window-tabs';
import { closeProjectOn, goHome, moveToNewWindow, tearOutTab, wantsNewWindow, type MoveDeps, type TearOutDeps } from './windows';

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
            save: async () => {
                steps.push('save');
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
        useToasts.setState({ toasts: [] });
    });

    test('with tabs the window goes on to the tab beside it, and the moved one leaves its tabs', async () => {
        useWindowTabs.setState({ tabs: { keys: ['local:a', 'local:b'], active: 'local:a' } });
        const { deps, steps } = spyMove();
        expect(await moveToNewWindow(deps)).toBe(true);
        expect(steps).toEqual(['save', 'move', 'show local:b']);
        expect(useWindowTabs.getState().tabs.keys).toEqual(['local:b']);
    });

    test('writes what is on screen, hands the project over, and only then lets go of it', async () => {
        const { deps, steps } = spyMove();
        expect(await moveToNewWindow(deps)).toBe(true);
        expect(steps).toEqual(['save', 'move', 'leave', 'start']);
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
        expect(steps).toEqual(['save', 'move']);
    });

    test('staying with a conflict moves nothing', async () => {
        const { deps, steps } = spyMove({ confirm: async () => null });
        expect(await moveToNewWindow(deps)).toBe(false);
        expect(steps).toEqual([]);
    });

    test('a save that fails keeps the project here, and says so', async () => {
        const { deps, steps } = spyMove({ save: () => Promise.reject(new Error('The disk is full')) });
        expect(await moveToNewWindow(deps)).toBe(false);
        expect(steps).toEqual([]);
        expect(useToasts.getState().toasts).toMatchObject([{ kind: 'error', title: 'Could not save the project', description: 'The disk is full' }]);
    });

    test('a project picked while the last edits are saved is not the one that moves', async () => {
        let shown = 'local:a';
        const { deps, steps } = spyMove({ shownKey: () => shown, save: async () => void (shown = 'local:b') });
        expect(await moveToNewWindow(deps)).toBe(false);
        expect(steps).toEqual([]);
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
        tabDrag: async (phase: 'start' | 'end' | 'cancel', key: string) => {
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
        expect(steps).toEqual(['save', 'show local:a']);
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
        ['cannot be saved', { save: () => Promise.reject(new Error('The disk is full')) }],
        ['has a conflict the person stays with', { confirm: async () => null }]
    ])('the tab on screen comes back when its project %s', async (_why, over) => {
        const shell = windowShell('local:b');
        await windowWith(['a', 'b'], shell);
        const { deps, steps } = spyTearOut(shell.shell, 'local:b');
        expect(await tearOutTab('local:b', { x: 10, y: 10 }, 80, { ...deps, ...over })).toBe(false);
        expect(shell.heard.some((heard) => heard.startsWith('start'))).toBe(false);
        expect(steps).toEqual([]);
        expect(useWindowTabs.getState().tabs).toEqual({ keys: ['local:a', 'local:b'], active: 'local:b' });
        useToasts.setState({ toasts: [] });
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
        useSettings.setState({ projectNavigation: previousNavigation });
        showProject(null);
    });

    function showWithConflict(steps: string[]): ProjectSummary {
        useSettings.setState({ projectNavigation: 'switcher' });
        showProject('a');
        const projects = {
            closeProject: async (leaving?: LeaveAnswer) => {
                steps.push(leaving?.dropsConflict() === true ? 'close without the conflict' : 'close');
                showProject(null);
            }
        };
        useWindow.setState({ content: { kind: 'workspace', workspace: { connection: { projects } } as unknown as Workspace } });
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
        expect(steps).toEqual(['let go', 'close without the conflict']);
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
