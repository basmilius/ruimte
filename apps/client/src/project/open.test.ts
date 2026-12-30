import { beforeEach, describe, expect, test } from 'bun:test';
import { endpoint } from '../../testing/fake-link';
import { memoryStorage } from '../../testing/memory-storage';
import { useEndpoints } from '../state/endpoints';
import type { OpenRequest } from '../workspace/connections';
import { useWindow } from '../workspace/window';
import { bootWindow, switchRun, type SwitchDeps, type SwitchPlan, type Whereabouts } from './open';

function stored(value: unknown): Map<string, string> {
    return new Map([['ruimte.lastProject', JSON.stringify(value)]]);
}

function describeRequest(request: OpenRequest): string {
    if ('projectId' in request) {
        return `project:${request.projectId}`;
    }
    return `folder:${request.folder}:${request.createFolder}`;
}

function spyDeps(start: Whereabouts | null, over: Partial<SwitchDeps> = {}): { deps: SwitchDeps; steps: string[]; here: () => Whereabouts | null } {
    const steps: string[] = [];
    let current = start;
    let live = start !== null;
    const deps: SwitchDeps = {
        ensure: async (endpointId) => {
            steps.push(`ensure:${endpointId}`);
            return endpointId;
        },
        current: () => current,
        live: () => live,
        hold: async () => () => undefined,
        leave: async (leaving) => {
            steps.push(leaving?.dropsConflict() === true ? 'leave:drops' : 'leave');
            live = false;
        },
        enter: async (endpointId, request) => {
            steps.push(`enter:${endpointId}:${describeRequest(request)}`);
            current = { endpointId, projectId: 'projectId' in request ? request.projectId : 'opened' };
            live = true;
        },
        toStart: () => {
            steps.push('start');
            current = null;
            live = false;
        },
        claim: async () => true,
        ...over
    };
    return { deps, steps, here: () => current };
}

function opener(opened: string[]) {
    return async (endpointId: string, projectId: string): Promise<'done'> => {
        opened.push(`${endpointId}:${projectId}`);
        return 'done';
    };
}

const HERE: Whereabouts = { endpointId: 'local', projectId: 'p0' };

function run(plan: SwitchPlan, deps: SwitchDeps, controller = new AbortController(), opening: () => void = () => undefined) {
    const handle = switchRun(plan, deps);
    return { handle, done: handle.steps({ signal: controller.signal, opening }) };
}

function folder(endpointId: string, createFolder = false): SwitchPlan {
    return { kind: 'folder', endpointId, folder: '/work/atlas', createFolder };
}

describe('opening a folder on the machine it is on', () => {
    test('from the start screen the machine is reached and the folder opens in a workspace', async () => {
        const { deps, steps } = spyDeps(null);
        await run(folder('local'), deps).done;
        expect(steps).toEqual(['ensure:local', 'enter:local:folder:/work/atlas:false']);
    });

    test('with a project open, that project is left before the next one is built', async () => {
        const { deps, steps } = spyDeps(HERE);
        await run(folder('daemon-b', true), deps).done;
        expect(steps).toEqual(['ensure:daemon-b', 'leave', 'enter:daemon-b:folder:/work/atlas:true']);
    });

    test('a machine only the account knows is opened under the row the connect made for it', async () => {
        const { deps, steps } = spyDeps(null, {
            ensure: async (endpointId) => {
                steps.push(`ensure:${endpointId}`);
                return 'attic-row';
            }
        });
        await run(folder('attic'), deps).done;
        expect(steps).toEqual(['ensure:attic', 'enter:attic-row:folder:/work/atlas:false']);
    });

    test('a machine that cannot be reached fails with its reason and leaves the open project alone', async () => {
        const { deps, steps } = spyDeps(HERE, {
            ensure: () => Promise.reject(new Error('No network path to the machine'))
        });
        await expect(run(folder('daemon-b'), deps).done).rejects.toThrow('No network path to the machine');
        expect(steps).toEqual([]);
    });
});

describe('opening a project', () => {
    test('the project step starts only once the machine answered', async () => {
        let resolveEnsure!: (id: string) => void;
        const { deps } = spyDeps(null, { ensure: () => new Promise((resolve) => (resolveEnsure = resolve)) });
        const phases: string[] = [];
        const { done } = run({ kind: 'project', endpointId: 'daemon-b', projectId: 'q1' }, deps, undefined, () => phases.push('opening'));
        await Promise.resolve();
        expect(phases).toEqual([]);
        resolveEnsure('daemon-b');
        await done;
        expect(phases).toEqual(['opening']);
    });

    test('the project that is already open moves nothing', async () => {
        const { deps, steps } = spyDeps(HERE);
        await run({ kind: 'project', endpointId: 'local', projectId: 'p0' }, deps).done;
        expect(steps).toEqual(['ensure:local']);
    });

    test('a run canceled while connecting stops before anything moves, and going back undoes nothing', async () => {
        const controller = new AbortController();
        const { deps, steps } = spyDeps(HERE, {
            ensure: (_endpointId, signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('stopped'))))
        });
        const { handle, done } = run({ kind: 'project', endpointId: 'daemon-b', projectId: 'q1' }, deps, controller);
        controller.abort('back');
        await expect(done).rejects.toThrow('stopped');
        await handle.back();
        expect(steps).toEqual([]);
    });

    test('going back after the next project opened leaves it and builds the one before again', async () => {
        const { deps, steps, here } = spyDeps(HERE);
        const { handle, done } = run({ kind: 'project', endpointId: 'daemon-b', projectId: 'q1' }, deps);
        await done;
        steps.length = 0;
        await handle.back();
        expect(steps).toEqual(['leave', 'ensure:local', 'enter:local:project:p0']);
        expect(here()).toEqual(HERE);
    });

    test('a project that does not open after the old one was left comes back on the way back', async () => {
        const { deps, steps } = spyDeps(HERE, {
            enter: async (endpointId, request) => {
                steps.push(`enter:${endpointId}:${describeRequest(request)}`);
                if (endpointId === 'daemon-b') {
                    throw new Error('That project is gone');
                }
            }
        });
        const { handle, done } = run({ kind: 'project', endpointId: 'daemon-b', projectId: 'q1' }, deps);
        await expect(done).rejects.toThrow('That project is gone');
        steps.length = 0;
        await handle.back();
        expect(steps).toEqual(['ensure:local', 'enter:local:project:p0']);
    });

    test('a project that cannot come back leaves the start screen rather than a workspace without one', async () => {
        const { deps, steps } = spyDeps(HERE, {
            enter: () => Promise.reject(new Error('That machine is not answering'))
        });
        const { handle, done } = run({ kind: 'project', endpointId: 'daemon-b', projectId: 'q1' }, deps);
        await expect(done).rejects.toThrow('That machine is not answering');
        steps.length = 0;
        await handle.back();
        expect(steps).toEqual(['ensure:local', 'start']);
    });

    test('going back from a project opened on the start screen returns to the start screen', async () => {
        const { deps, steps } = spyDeps(null);
        const { handle, done } = run({ kind: 'project', endpointId: 'local', projectId: 'p1' }, deps);
        await done;
        steps.length = 0;
        await handle.back();
        expect(steps).toEqual(['leave', 'start']);
    });
});

describe('leaving a conflict behind on the way to another project', () => {
    const other = { kind: 'project', endpointId: 'daemon-b', projectId: 'q1' } as const;

    test('the project is left without the edits the person let go of', async () => {
        const { deps, steps } = spyDeps(HERE);
        await switchRun(other, deps, { dropsConflict: () => true }).steps({ signal: new AbortController().signal, opening: () => undefined });
        expect(steps).toEqual(['ensure:daemon-b', 'leave:drops', 'enter:daemon-b:project:q1']);
    });

    test('a conflict that comes up while the machine is reached stops the switch', async () => {
        let asked = true;
        const { deps, steps } = spyDeps(HERE, {
            ensure: async (endpointId) => {
                asked = false;
                return endpointId;
            },
            leave: async (leaving) => {
                if (leaving?.dropsConflict() !== true) {
                    throw new Error('conflict');
                }
            }
        });
        const run = switchRun(other, deps, { dropsConflict: () => asked });
        await expect(run.steps({ signal: new AbortController().signal, opening: () => undefined })).rejects.toThrow('conflict');
        expect(steps).toEqual([]);
    });
});

describe('after a switch that left the open project and then failed', () => {
    const gone = { kind: 'project', endpointId: 'daemon-b', projectId: 'q1' } as const;

    async function failed(over: Partial<SwitchDeps> = {}): Promise<ReturnType<typeof spyDeps>> {
        const spied = spyDeps(HERE, over);
        const enter = spied.deps.enter;
        spied.deps.enter = async (endpointId, request) => {
            if ('projectId' in request && request.projectId === gone.projectId) {
                throw new Error('That project is gone');
            }
            await enter(endpointId, request);
        };
        await expect(run(gone, spied.deps).done).rejects.toThrow('That project is gone');
        spied.steps.length = 0;
        return spied;
    }

    test('picking the project still on screen opens it again', async () => {
        const claims: string[] = [];
        const { deps, steps } = await failed(claiming(claims));
        await run({ kind: 'project', ...HERE }, deps).done;
        expect(claims).toEqual(['claim:daemon-b:q1', 'claim:local:p0']);
        expect(steps).toEqual(['ensure:local', 'leave', 'enter:local:project:p0']);
        expect(deps.live()).toBe(true);
    });

    test('picking one another window has opens the project still on screen again', async () => {
        const { deps, steps, here } = await failed(claiming([], ['daemon-c:r1']));
        await run({ kind: 'project', endpointId: 'daemon-c', projectId: 'r1' }, deps).done;
        expect(steps).toEqual(['ensure:daemon-c', 'ensure:local', 'enter:local:project:p0']);
        expect(here()).toEqual(HERE);
    });

    test('going back from a machine that does not answer opens the project still on screen again', async () => {
        const { deps, steps } = await failed();
        const ensure = deps.ensure;
        deps.ensure = (endpointId, signal) => (endpointId === 'daemon-c' ? Promise.reject(new Error('No answer')) : ensure(endpointId, signal));
        const { handle, done } = run({ kind: 'project', endpointId: 'daemon-c', projectId: 'r1' }, deps);
        await expect(done).rejects.toThrow('No answer');
        await handle.back();
        expect(steps).toEqual(['ensure:local', 'enter:local:project:p0']);
    });
});

function claiming(steps: string[], taken: string[] = []): Pick<SwitchDeps, 'claim'> {
    return {
        claim: async (project) => {
            const key = project === null ? 'none' : `${project.endpointId}:${project.projectId}`;
            steps.push(`claim:${key}`);
            return !taken.includes(key);
        }
    };
}

describe('one project in one window', () => {
    test('the shell is asked for the project before the open one is left', async () => {
        const { deps, steps } = spyDeps(HERE);
        deps.claim = claiming(steps).claim;
        await run({ kind: 'project', endpointId: 'daemon-b', projectId: 'q1' }, deps).done;
        expect(steps).toEqual(['ensure:daemon-b', 'claim:daemon-b:q1', 'leave', 'enter:daemon-b:project:q1']);
    });

    test('a project another window has stays there, and this window stays where it was', async () => {
        const claims: string[] = [];
        const { deps, steps, here } = spyDeps(HERE, claiming(claims, ['daemon-b:q1']));
        await run({ kind: 'project', endpointId: 'daemon-b', projectId: 'q1' }, deps).done;
        expect(steps).toEqual(['ensure:daemon-b']);
        expect(here()).toEqual(HERE);
    });

    test('a run canceled after the claim asks for the project on screen again', async () => {
        const claims: string[] = [];
        const controller = new AbortController();
        const { deps, steps } = spyDeps(HERE, {
            claim: async (project) => {
                claims.push(project === null ? 'none' : `${project.endpointId}:${project.projectId}`);
                controller.abort('back');
                return true;
            }
        });
        const { handle, done } = run({ kind: 'project', endpointId: 'daemon-b', projectId: 'q1' }, deps, controller);
        await done;
        await handle.back();
        expect(claims).toEqual(['daemon-b:q1', 'local:p0']);
        expect(steps).toEqual(['ensure:daemon-b']);
    });

    test('going back asks for the project it opens again, and a taken one leaves the start screen', async () => {
        const claims: string[] = [];
        const { deps, steps } = spyDeps(HERE, {
            ...claiming(claims, ['local:p0']),
            enter: async (endpointId, request) => {
                steps.push(`enter:${endpointId}:${describeRequest(request)}`);
                if (endpointId === 'daemon-b') {
                    throw new Error('That project is gone');
                }
            }
        });
        const { handle, done } = run({ kind: 'project', endpointId: 'daemon-b', projectId: 'q1' }, deps);
        await expect(done).rejects.toThrow('That project is gone');
        steps.length = 0;
        await handle.back();
        expect(claims).toEqual(['claim:daemon-b:q1', 'claim:local:p0']);
        expect(steps).toEqual(['start']);
    });

    test("a folder that turns out to be another window's project goes back to what was open", async () => {
        const claims: string[] = [];
        const { deps, steps, here } = spyDeps(HERE, claiming(claims, ['local:opened']));
        await run(folder('local'), deps).done;
        expect(claims).toEqual(['claim:local:opened', 'claim:local:p0']);
        expect(steps).toEqual(['ensure:local', 'leave', 'enter:local:folder:/work/atlas:false', 'leave', 'ensure:local', 'enter:local:project:p0']);
        expect(here()).toEqual(HERE);
    });
});

describe('the cold start', () => {
    beforeEach(() => {
        useEndpoints.setState({ endpoints: [endpoint('local'), endpoint('daemon-b')], activeId: 'local' });
        useWindow.setState({ content: { kind: 'start' }, booting: true, bootFailure: null, dormant: null });
    });

    test.each([
        ['nothing remembered', new Map<string, string>()],
        ['a machine that is no longer known', stored({ last: { endpointId: 'daemon-gone', projectId: 'q1' } })],
        // A record from before there was a `last` says nothing about where the work was.
        ['a record without a last', stored({ 'daemon-b': 'q1' })]
    ])('%s goes to the start screen at once', async (_case, storage) => {
        expect(await bootWindow(memoryStorage(storage))).toBeNull();
        expect(useWindow.getState().booting).toBe(false);
    });

    test('the last project is opened, and the start screen waits until that settled', async () => {
        let finish!: (outcome: 'failed') => void;
        const opened: string[] = [];
        const booted = bootWindow(
            memoryStorage(stored({ last: { endpointId: 'daemon-b', projectId: 'q1' }, byEndpoint: { 'daemon-b': 'q1' } })),
            (endpointId, projectId) => {
                opened.push(`${endpointId}:${projectId}`);
                return new Promise((resolve) => (finish = resolve));
            }
        );
        expect(opened).toEqual(['daemon-b:q1']);
        expect(useWindow.getState().booting).toBe(true);
        finish('failed');
        expect(await booted).toBe('failed');
        expect(useWindow.getState().booting).toBe(false);
        // Kept for the start screen, which puts it on top of Recent with a way to try again.
        expect(useWindow.getState().bootFailure).toMatchObject({ endpointId: 'daemon-b', projectId: 'q1' });
    });

    test('a window the shell opened on a project opens that one, whatever was remembered', async () => {
        const opened: string[] = [];
        await bootWindow(memoryStorage(stored({ last: { endpointId: 'local', projectId: 'p1' } })), opener(opened), true, {
            kind: 'project',
            endpointId: 'daemon-b',
            projectId: 'q1'
        });
        expect(opened).toEqual(['daemon-b:q1']);
    });

    test('a dormant window opens its project only once it is seen', async () => {
        let focus!: () => void;
        const opened: string[] = [];
        const booted = bootWindow(
            memoryStorage(new Map()),
            opener(opened),
            true,
            { kind: 'project', endpointId: 'daemon-b', projectId: 'q1', dormant: true },
            () => new Promise((resolve) => (focus = resolve))
        );
        expect(opened).toEqual([]);
        expect(useWindow.getState().dormant).toEqual({ endpointId: 'daemon-b', projectId: 'q1' });
        expect(useWindow.getState().booting).toBe(true);
        focus();
        expect(await booted).toBe('done');
        expect(opened).toEqual(['daemon-b:q1']);
        expect(useWindow.getState().dormant).toBeNull();
    });

    test('a window the shell opened on the start screen opens nothing', async () => {
        const opened: string[] = [];
        const outcome = await bootWindow(memoryStorage(stored({ last: { endpointId: 'local', projectId: 'p1' } })), opener(opened), true, { kind: 'start' });
        expect(outcome).toBeNull();
        expect(opened).toEqual([]);
        expect(useWindow.getState().booting).toBe(false);
    });

    describe('in an app that runs no machine', () => {
        const noMachine = async (target: Parameters<typeof bootWindow>[3], storage = memoryStorage(new Map())) => {
            const opened: string[] = [];
            let left = 0;
            const outcome = await bootWindow(
                storage,
                opener(opened),
                false,
                target,
                async () => undefined,
                async () => {
                    left++;
                    return true;
                }
            );
            return { outcome, opened, left };
        };

        test('a window on a project of this computer leaves once and opens nothing', async () => {
            const result = await noMachine({ kind: 'project', endpointId: 'local', projectId: 'p1' });
            expect(result).toEqual({ outcome: null, opened: [], left: 1 });
            expect(useWindow.getState().booting).toBe(false);
        });

        test('a bare address never closes the window', async () => {
            const result = await noMachine({ kind: 'last' }, memoryStorage(stored({ last: { endpointId: 'local', projectId: 'p1' } })));
            expect(result).toEqual({ outcome: null, opened: [], left: 0 });
        });

        test('a window on another machine opens it and stays', async () => {
            const result = await noMachine({ kind: 'project', endpointId: 'daemon-b', projectId: 'q1' });
            expect(result).toEqual({ outcome: 'done', opened: ['daemon-b:q1'], left: 0 });
        });
    });

    test("the bare project id of the first versions was this machine's", async () => {
        const opened: string[] = [];
        await bootWindow(memoryStorage(new Map([['ruimte.lastProject', 'p7']])), opener(opened), true);
        expect(opened).toEqual(['local:p7']);
    });
});
