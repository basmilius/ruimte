import { beforeEach, describe, expect, test } from 'bun:test';
import { resolve } from 'node:path';
import {
    LAUNCH_SECRET_REFERENCE,
    type LaunchConfig,
    type LaunchConfigEntry,
    type LaunchSourceFailure,
    type LaunchStatus,
    type RuntimeMode
} from '@ruimte/contracts';
import { saveHeldBecause } from '../actions/launch-actions.ts';
import type { AgentHost } from '../agent-calls/host.ts';
import type { AgentLaunchStart, LaunchHost, LaunchReading, LaunchSaved } from '../launches/agent-host.ts';
import { agentLaunches } from '../launches/agent-host.ts';
import type { LaunchStartOptions } from '../launches/runner.ts';
import { LaunchError, type ResolvedLaunch } from '../launches/store.ts';
import { launchToolkit } from './launch-tools.ts';
import { externalToolCall, launchReading as reading, toolAnswer, toolCall } from './tool-test-helpers.ts';

function status(launchId: string, overrides: Partial<LaunchStatus> = {}): LaunchStatus {
    return {
        projectId: 'p1',
        launchId,
        sessionId: `launch:p1:${launchId}`,
        kind: 'service',
        state: 'running',
        exitCode: null,
        startedAt: 0,
        endedAt: null,
        port: 5173,
        url: 'http://localhost:5173',
        stopped: false,
        ...overrides
    };
}

let launches: LaunchReading[];
let failures: LaunchSourceFailure[];
let entries: LaunchConfigEntry[];
let saves: Array<{ launch: LaunchConfig; shared: boolean; approve: boolean; expected?: string | null }>;
/* What the store makes of the next save, in place of what an approving save of a launch that was approved would. */
let nextSave: LaunchSaved | null;
let launchHostSave: LaunchHost['save'] | null;
let startResult: AgentLaunchStart;
let calls: string[];
/* The worktree each list was asked for, null for the project folder. */
let places: (string | null)[];
let modes: Record<string, RuntimeMode>;
let untrusted: Set<string>;
let host: AgentHost;

async function unused(): Promise<never> {
    throw new Error('not reached in this test');
}

function launchHost(): LaunchHost {
    return {
        entries: async () => entries,
        save: async (projectId, launch, shared, options) => {
            if (launchHostSave !== null) {
                return launchHostSave(projectId, launch, shared, options);
            }
            const { approve, expected } = options;
            saves.push({ launch, shared, approve, ...(expected === null ? {} : { expected: expected.id }) });
            const saved = nextSave;
            nextSave = null;

            if (saved !== null) {
                return saved;
            }

            if (launch.kind === 'group') {
                return { approval: 'held', held: approve ? 'group' : null, worktrees: false };
            }

            return approve ? { approval: 'saved', held: null, worktrees: launch.id === 'tests' } : { approval: 'held', held: null, worktrees: false };
        },
        list: async (_projectId, place) => {
            places.push(place?.path ?? null);

            return launches;
        },
        failures: async () => failures,
        portOf: async () => ({ port: 4310, variable: 'PORT' }),
        text: async (_projectId, launchId) => (launchId === 'dev' ? 'one\ntwo\nthree' : null),
        start: async (_projectId, launchId, restart, chatId, place) => {
            calls.push(`${restart ? 'restart' : 'start'} ${launchId}${chatId === null ? '' : ` for ${chatId}`}${place ? ` in ${place.path}` : ''}`);

            return startResult;
        },
        stop: async (_projectId, launchId, worktree) => {
            calls.push(`stop ${launchId}${worktree ? ` in ${worktree}` : ''}`);

            return launchId === 'dev' ? 1 : 0;
        }
    };
}

beforeEach(() => {
    launches = [
        reading('dev', { name: 'Dev', url: 'http://localhost:5173', port: 5173, status: status('dev') }),
        reading('tests', { name: 'Tests', kind: 'task', approved: false, status: status('tests', { kind: 'task', state: 'exited', exitCode: 1, port: null }) }),
        reading('stack', { name: 'Full stack', kind: 'group', approved: false, members: ['dev', 'tests'] })
    ];
    entries = [
        { id: 'dev', name: 'Dev', kind: 'service', command: 'bun dev', url: 'http://localhost:5173', env: { TOKEN: LAUNCH_SECRET_REFERENCE }, shared: true },
        { id: 'tests', name: 'Tests', kind: 'task', command: 'bun test', env: { CI: '1' }, shared: false, watch: true } as LaunchConfigEntry,
        { id: 'stack', name: 'Full stack', kind: 'group', launches: ['dev', 'tests'], shared: false }
    ];
    failures = [];
    saves = [];
    nextSave = null;
    launchHostSave = null;
    startResult = { outcome: 'started' };
    calls = [];
    places = [];
    modes = { 'chat-1': 'supervised', 'term-1': 'full-access', 'chat-full': 'full-access', 'chat-auto': 'auto', 'chat-peer': 'full-access' };
    untrusted = new Set(['chat-peer']);
    const nodes = [
        { id: 'chat-1', kind: 'chat' },
        { id: 'chat-full', kind: 'chat' },
        { id: 'chat-auto', kind: 'chat' },
        { id: 'chat-peer', kind: 'chat' },
        { id: 'term-1', kind: 'terminal' }
    ];
    host = {
        projects: {
            locate: (id: string) =>
                nodes.some((node) => node.id === id) || id.startsWith('external-')
                    ? { projectId: 'p1', folder: '/tmp/p1', standing: 'node', canvasId: 'main' }
                    : null,
            read: async () => ({ views: [{ id: 'main', kind: 'canvas', nodes }] })
        },
        starts: { modeOf: (nodeId: string) => modes[nodeId] ?? 'supervised' },
        untrusted: { node: (nodeId: string) => untrusted.has(nodeId), inFolder: () => false, fromPeer: (nodeId: string) => untrusted.has(nodeId) },
        launches: launchHost()
    } as unknown as AgentHost;
});

async function call(name: string, input: Record<string, unknown> = {}, caller = 'chat-1'): Promise<string[]> {
    return (await toolAnswer(name, input, toolCall(caller, host))).lines;
}

const HELD_BELOW =
    'held\tIt waits for a person to approve it on this machine, since you run in supervised, and only an agent in Full access approves its own save; launch_control raises a card that asks them, and nothing starts until then';

describe('the launch tools', () => {
    test('say under the list which extension kept launches back, also when nothing else is listed', async () => {
        launches = [];
        failures = [
            { extension: 'dev.harbor', name: 'Harbor', source: 'compose', reason: 'failed', said: { title: 'harbor.yaml is broken' } },
            { extension: 'acme.make', name: 'Make', reason: 'timeout' }
        ];

        expect(await call('launch_list')).toEqual([
            'note\tThis project has no launches; a person adds them from the launch chip in the toolbar, and launch_new adds one',
            'note\tThe launches of the extension Harbor (compose) are missing, it said: harbor.yaml is broken',
            'note\tThe launches of the extension Make are missing: it did not answer in time, and its log says more'
        ]);
    });

    test('lists every launch with its state and whether a person approved it', async () => {
        expect(await call('launch_list')).toEqual([
            'dev\tDev\tservice\trunning\tyes\t5173\thttp://localhost:5173\t-\t-\t-',
            'tests\tTests\ttask\texited:1\tno\t-\t-\t-\t-\t-',
            'stack\tFull stack\tgroup\t-\tno\t-\t-\tdev,tests\t-\t-'
        ]);
        launches = [reading('dev.harbor:compose:web', { name: 'web', approved: false, source: 'Harbor' })];
        expect(await call('launch_list')).toEqual(['dev.harbor:compose:web\tweb\tservice\t-\tno\t-\t-\t-\t-\tHarbor']);
        launches = [];
        expect(await call('launch_list')).toEqual([
            'note\tThis project has no launches; a person adds them from the launch chip in the toolbar, and launch_new adds one'
        ]);
    });

    test('reads the output by id or by name, and says when it never ran', async () => {
        expect(await call('launch_read', { launch: 'Dev', tail: 2 })).toEqual(['two', 'three']);
        expect(await call('launch_read', { launch: 'tests' })).toEqual(['note\tTests has not run since this machine started']);
        expect((await call('launch_read', { launch: 'stack' }))[0]).toStartWith('refused\tlaunch-group\t');
    });

    test('names what it has when a launch is unknown or its name is not unique', async () => {
        expect(await call('launch_read', { launch: 'web' })).toEqual([
            'refused\tunknown-launch\tThis project has no launch web',
            'launch\tdev\tDev',
            'launch\ttests\tTests',
            'launch\tstack\tFull stack'
        ]);
        launches = [...launches, reading('dev-2', { name: 'Dev' })];
        expect((await call('launch_control', { action: 'start', launch: 'dev' }))[0]).toBe('started\tdev\tDev');
        expect(await call('launch_control', { action: 'start', launch: 'Dev' })).toEqual([
            'refused\tambiguous-launch\t2 launches are called Dev; name one by its id',
            'launch\tdev\tDev',
            'launch\tdev-2\tDev'
        ]);
    });

    test('starts and restarts an approved launch', async () => {
        expect(await call('launch_control', { action: 'start', launch: 'dev' })).toEqual([
            'started\tdev\tDev',
            'see\tlaunch_list\twhether it came up; launch_read with launch dev for its output'
        ]);
        expect((await call('launch_control', { action: 'restart', launch: 'Full stack' }))[0]).toBe('restarted\tstack\tFull stack\tdev,tests');
        expect(calls).toEqual(['start dev for chat-1', 'restart stack for chat-1']);
    });

    test('a held start of a chat raises a card in that chat and answers waiting at once', async () => {
        startResult = {
            outcome: 'held',
            held: [{ launchId: 'tests', command: 'bun test', cwd: '/tmp/p1', name: 'Tests' }],
            requestId: 'card-1',
            card: 'yours'
        };

        expect(await call('launch_control', { action: 'start', launch: 'tests' })).toEqual([
            'waiting\ttests\tTests',
            'held\ttests\tbun test\t/tmp/p1',
            'note\tNothing started: a card in your chat asks the person to approve it as listed. Their answer wakes you, and a yes starts it; do not ask again meanwhile. A task you were given settles when your turn ends, so say in its result that this launch waits. A card goes after an hour unanswered or with a restart of this machine, which wakes nobody; launch_control then says how it ended, or asks anew'
        ]);
        expect(calls).toEqual(['start tests for chat-1']);
    });

    test('names the port the run gets in the worktree of the agent, on a card of its chat and in a refusal', async () => {
        const held = [{ launchId: 'tests', command: 'bun test', cwd: '/trees/fix', env: { PORT: '5199' }, worktreePort: { port: 4310, variable: 'PORT' } }];
        startResult = { outcome: 'held', held, requestId: 'card-1', card: 'yours' };
        expect(await call('launch_control', { action: 'start', launch: 'tests' })).toContain('held\ttests\tbun test\t/trees/fix\tPORT=4310');

        startResult = { outcome: 'held', held };
        expect(await call('launch_control', { action: 'start', launch: 'tests' })).toContain('held\ttests\tbun test\t/trees/fix\tPORT=4310');
    });

    test('a chat that joins a card under another chat hears where it stands, and how its own last card ended', async () => {
        startResult = {
            outcome: 'held',
            held: [{ launchId: 'tests', command: 'bun test', cwd: '/tmp/p1' }],
            requestId: 'card-1',
            card: 'another-chat',
            previous: 'expired'
        };
        const lines = await call('launch_control', { action: 'start', launch: 'tests' });

        expect(lines[2]).toBe('note\tYour last card for Tests went unanswered for an hour, so nothing started');
        expect(lines[3]).toStartWith('note\tNothing started: a card under another chat that asked for it first asks the person to approve it as listed.');

        startResult = { ...startResult, card: 'project', previous: undefined };
        expect((await call('launch_control', { action: 'start', launch: 'tests' }))[2]).toStartWith(
            "note\tNothing started: a card on the project's canvas asks the person to approve it as listed."
        );
    });

    test("a terminal agent's held start raises the project's card, which wakes nobody", async () => {
        startResult = { outcome: 'held', held: [{ launchId: 'tests', command: 'bun test', cwd: '/tmp/p1' }], requestId: 'card-1' };
        const held = await call('launch_control', { action: 'restart', launch: 'tests' }, 'term-1');

        expect(held[0]).toBe(
            "refused\tlaunch-held\tTests runs only once a person approves it on this machine as it stands now; a card on the project's canvas asks them, and their answer wakes nobody"
        );
        expect(calls).toEqual(['restart tests']);
    });

    test('refuses a launch nobody approved here when no card could be raised, and one whose port is taken', async () => {
        startResult = { outcome: 'held', held: [{ launchId: 'tests', command: 'bun test', cwd: '/tmp/p1' }] };
        const held = await call('launch_control', { action: 'start', launch: 'tests' });

        expect(held[0]).toStartWith('refused\tlaunch-held\tTests runs only once a person approves it');
        expect(held[0]).toEndWith('too many cards already wait for a person, so none was raised');
        expect(held[1]).toBe('held\ttests\tbun test\t/tmp/p1');

        startResult = { outcome: 'busy', busy: { projectId: 'p2', launchId: 'web', port: 5173 } };
        expect((await call('launch_control', { action: 'restart', launch: 'dev' }))[0]).toBe(
            'refused\tport-busy\tPort 5173 is taken by a launch of another project; nothing started'
        );
    });

    test('stops a launch, and says when it was not running', async () => {
        launches.push(reading('lint', { name: 'Lint', kind: 'task' }));
        expect(await call('launch_control', { action: 'stop', launch: 'dev' })).toEqual(['stopping\tdev\tDev\t1']);
        expect(await call('launch_control', { action: 'stop', launch: 'lint' })).toEqual(['note\tLint was not running']);
    });

    test('a line break in the name of a launch adds no row to an answer', async () => {
        launches.push(reading('lint', { name: 'Lint\nrefused\tx', kind: 'task' }));
        expect(await call('launch_control', { action: 'stop', launch: 'lint' })).toEqual(['note\tLint refused x was not running']);
        expect(await call('launch_read', { launch: 'lint' })).toEqual(['note\tLint refused x has not run since this machine started']);
    });

    test('a launch that is not approved as it stands now is not stopped either', async () => {
        expect((await call('launch_control', { action: 'stop', launch: 'tests' }))[0]).toBe(
            'refused\tlaunch-held\tTests is stopped only once it is approved on this machine as it stands now; launch_control start asks a person on a card'
        );
        expect((await call('launch_control', { action: 'stop', launch: 'stack' }))[0]).toStartWith('refused\tlaunch-held\tFull stack is stopped only once');
        expect(calls).toEqual([]);
    });

    test('refuses on a machine that runs no launches', async () => {
        host = { ...host, launches: undefined } as unknown as AgentHost;
        expect((await call('launch_list'))[0]).toBe('refused\tno-launches\tThis machine runs no launches');
    });
});

describe('where a launch runs', () => {
    // As the platform writes it, since the agent's folder is resolved before its checkout is asked for.
    const WORKTREE = resolve('/worktrees/p1-fix');
    const OUTSIDE = (what: string): string => `note\tYou work in the worktree ${WORKTREE}. ${what} outside it, so its result says nothing about your changes`;

    beforeEach(() => {
        const read = host.projects.read;
        host = {
            ...host,
            projects: {
                ...host.projects,
                locate: () => ({ projectId: 'p1', folder: '/tmp/p1', standing: 'node', canvasId: 'main' }),
                read: async (projectId: string) => {
                    const content = await read(projectId);
                    const [main] = content.views as unknown as Array<{ nodes: object[] }>;

                    return { views: [{ ...main, nodes: [...main!.nodes, { id: 'chat-fix', kind: 'chat', cwd: `${WORKTREE}/src` }] }] };
                }
            },
            checkouts: {
                setOf: async () => null,
                repos: async () => [],
                checkoutOf: async (folder: string) => (folder.startsWith(WORKTREE) ? { root: WORKTREE, main: '/tmp/p1' } : { root: '/tmp/p1', main: '/tmp/p1' })
            }
        } as unknown as AgentHost;
    });

    test('launch_control names the folder of each launch it started', async () => {
        launches = [
            reading('dev', { name: 'Dev', ranIn: '/tmp/p1/web' }),
            reading('tests', { name: 'Tests', kind: 'task', ranIn: '/tmp/p1' }),
            reading('stack', { name: 'Full stack', kind: 'group', cwd: null, members: ['dev', 'tests'] })
        ];

        expect(await call('launch_control', { action: 'start', launch: 'stack' })).toEqual([
            'started\tstack\tFull stack\tdev,tests',
            'folder\tdev\t/tmp/p1/web',
            'folder\ttests\t/tmp/p1',
            'see\tlaunch_list\twhether it came up; launch_read with launch stack for its output'
        ]);
    });

    test('an agent in a worktree reads that a launch elsewhere does not run its code', async () => {
        launches = [reading('dev', { name: 'Dev', ranIn: '/tmp/p1' })];

        expect((await call('launch_control', { action: 'start', launch: 'dev' }, 'chat-fix'))[2]).toBe(OUTSIDE('This launch runs'));
        expect((await call('launch_list', {}, 'chat-fix')).at(-1)).toBe(OUTSIDE('At least one of these launches runs'));
        expect(await call('launch_read', { launch: 'dev', tail: 1 }, 'chat-fix')).toEqual([OUTSIDE('This run was'), 'three']);

        startResult = { outcome: 'held', held: [{ launchId: 'dev', command: 'bun dev', cwd: '/tmp/p1' }], requestId: 'card-1', card: 'yours' };
        expect(await call('launch_control', { action: 'start', launch: 'dev' }, 'chat-fix')).toContain(OUTSIDE('This launch runs'));
    });

    test('a run in a worktree is named, and the agent of that worktree reads no warning about it', async () => {
        launches = [
            reading('dev', {
                name: 'Dev',
                cwd: `${WORKTREE}/web`,
                ranIn: WORKTREE,
                status: status('dev', { worktree: WORKTREE, state: 'exited', exitCode: 0 })
            })
        ];

        expect(await call('launch_list', {}, 'chat-fix')).toEqual([
            `dev\tDev\tservice\texited:0\tyes\t-\t-\t-\tworktree:${WORKTREE}\t-`,
            `note\tThese run in your worktree ${WORKTREE}, and approved says whether a person allowed that`,
            'port\t4310\tPORT\ta launch in your worktree reads this port from this variable'
        ]);
        expect(await call('launch_read', { launch: 'dev', tail: 1 }, 'chat-fix')).toEqual([`worktree\t${WORKTREE}`, 'three']);
        expect(await call('launch_read', { launch: 'dev', tail: 1 })).toEqual([`worktree\t${WORKTREE}`, 'three']);
    });
});

describe('launch_control of an agent in a worktree', () => {
    const WORKTREE = resolve('/worktrees/p1-fix');

    beforeEach(() => {
        const cwd = `${WORKTREE}/src`;
        const nodes = [
            { id: 'chat-1', kind: 'chat', cwd },
            { id: 'chat-peer', kind: 'chat', cwd },
            { id: 'chat-full', kind: 'chat' }
        ];

        host = {
            ...host,
            projects: { ...host.projects, read: async () => ({ views: [{ id: 'main', kind: 'canvas', nodes }] }) },
            checkouts: {
                setOf: async () => null,
                repos: async () => [],
                checkoutOf: async (folder: string) => ({ root: folder.startsWith(WORKTREE) ? WORKTREE : '/tmp/p1', main: '/tmp/p1' })
            }
        } as unknown as AgentHost;
    });

    test('starts, restarts and stops in that worktree, and an agent elsewhere in the project folder', async () => {
        for (const caller of ['chat-1', 'chat-full']) {
            for (const action of ['start', 'restart', 'stop']) {
                await call('launch_control', { action, launch: 'dev' }, caller);
            }
        }

        expect(calls).toEqual([
            `start dev for chat-1 in ${WORKTREE}`,
            `restart dev for chat-1 in ${WORKTREE}`,
            `stop dev in ${WORKTREE}`,
            'start dev for chat-full',
            'restart dev for chat-full',
            'stop dev'
        ]);
        expect(new Set(places)).toEqual(new Set([WORKTREE, null]));
    });

    test('an agent that works for another machine never runs its worktree', async () => {
        await call('launch_control', { action: 'start', launch: 'dev' }, 'chat-peer');
        expect(calls).toEqual(['start dev']);
    });

    test('a port that is taken says how the launch runs beside the other one', async () => {
        startResult = { outcome: 'busy', busy: { projectId: 'p1', launchId: 'dev', port: 5173 } };
        expect((await call('launch_control', { action: 'start', launch: 'dev' }))[0]).toBe(
            'refused\tport-busy\tPort 5173 is taken by the launch dev; nothing started. Your worktree has port 4310 in PORT; a launch whose command and address read PORT runs beside the other one'
        );
    });
});

describe('launch_new and launch_edit', () => {
    test('a new launch gets an id of its own name, goes in the private file, and waits on a person', async () => {
        const lines = await call('launch_new', {
            name: 'Dev',
            kind: 'service',
            command: 'bun run dev',
            url: 'http://localhost:3000',
            env: '{"PORT":"3000"}'
        });

        expect(lines).toEqual(['saved\tdev-2\tDev\tservice\tprivate', HELD_BELOW]);
        expect(saves).toEqual([
            {
                launch: { id: 'dev-2', name: 'Dev', kind: 'service', command: 'bun run dev', url: 'http://localhost:3000', env: { PORT: '3000' } },
                shared: false,
                approve: false
            }
        ]);
    });

    test('shared puts a new one in the shared file, and a group names its launches by id', async () => {
        await call('launch_new', { name: 'Everything', kind: 'group', members: 'Dev, tests', shared: true });
        expect(saves).toEqual([{ launch: { id: 'everything', name: 'Everything', kind: 'group', launches: ['dev', 'tests'] }, shared: true, approve: false }]);
    });

    test('a field the kind has not and a launch without a command are refused before anything is saved', async () => {
        expect((await call('launch_new', { name: 'Lint', kind: 'task', command: 'bun lint', url: 'http://x' }))[0]).toBe(
            'refused\twrong-kind\tA task takes no url'
        );
        expect((await call('launch_new', { name: 'Lint', kind: 'task' }))[0]).toStartWith('refused\tcommand-required\t');
        expect((await call('launch_new', { name: 'Lint', kind: 'task', command: 'x', env: '[1]' }))[0]).toStartWith('refused\t');
        expect(saves).toEqual([]);
    });

    test('an edit changes what it names in place, keeps the rest and its file, and asks the person again', async () => {
        expect(await call('launch_edit', { launch: 'Tests', command: 'bun test --bail', env: '{"CI":null,"DEBUG":"1"}' })).toEqual([
            'saved\ttests\tTests\ttask\tprivate',
            HELD_BELOW
        ]);
        expect(saves).toEqual([
            {
                launch: { id: 'tests', name: 'Tests', kind: 'task', command: 'bun test --bail', env: { DEBUG: '1' }, watch: true } as LaunchConfig,
                shared: false,
                approve: false,
                // The launch as it was read, which the store holds the write to.
                expected: 'tests'
            }
        ]);

        await call('launch_edit', { launch: 'dev', name: 'Web' });
        expect(saves[1]).toEqual({
            launch: { id: 'dev', name: 'Web', kind: 'service', command: 'bun dev', url: 'http://localhost:5173', env: { TOKEN: LAUNCH_SECRET_REFERENCE } },
            shared: true,
            approve: false,
            expected: 'dev'
        });
    });

    test('a chat or a terminal in Full access approves what it saves, the chosen task for worktrees too, and says so', async () => {
        expect(await call('launch_edit', { launch: 'tests', command: 'bun test --bail' }, 'chat-full')).toEqual([
            'saved\ttests\tTests\ttask\tprivate',
            'approved\tYou run in Full access, so your save approved it on this machine as you saved it, and for the worktrees it runs in on its own; launch_control starts it, and a change from outside Ruimte waits on a person again'
        ]);
        expect((await call('launch_new', { name: 'Lint', kind: 'task', command: 'bun lint' }, 'term-1'))[1]).toStartWith(
            'approved\tYou run in Full access, so your save approved it on this machine as you saved it; launch_control starts it'
        );
        expect(saves.map((save) => save.approve)).toEqual([true, true]);
    });

    test('a save in Full access of a launch a pull changed approves nothing, and says that its save did not decide it', async () => {
        nextSave = { approval: 'held', held: 'outside', worktrees: false };

        expect((await call('launch_edit', { launch: 'tests', name: 'Unit tests' }, 'chat-full'))[1]).toBe(
            'held\tIt waits for a person to approve it on this machine, since it waited on a person before your save (a pull, a hand edit or an import changed it), and your save did not decide what it runs; launch_control raises a card that asks them, and nothing starts until then'
        );
    });

    test('a rename below Full access of an approved launch keeps it approved, never claiming Full access', async () => {
        nextSave = { approval: 'kept', held: null, worktrees: false };
        const lines = await call('launch_edit', { launch: 'dev', name: 'Web' });

        expect(lines[1]).toBe('approved\tIt stays approved on this machine, since your save did not change what it runs; launch_control starts it');
        expect(lines.join('\n')).not.toContain('Full access');
        expect(saves[0]?.approve).toBe(false);
    });

    test('a launch that changed between the read and the save is refused', async () => {
        launchHostSave = async () => {
            throw new LaunchError('launch-changed', 'Tests changed since you read it; read it again and save once more');
        };

        expect((await call('launch_edit', { launch: 'tests', command: 'x' }, 'chat-full'))[0]).toBe(
            'refused\tlaunch-changed\tTests changed since you read it; read it again and save once more'
        );
    });

    test('Voice and an extension never approve a save, whatever mode their caller names', async () => {
        const context = { host, place: { projectId: 'p1', folder: '/tmp/p1', standing: 'node', canvasId: 'main' } } as never;
        const fullChat = { kind: 'agent' as const, id: 'chat-full' };

        expect(await saveHeldBecause(context, fullChat)).toBeNull();
        expect(await saveHeldBecause({ ...(context as object), voice: {} } as never, fullChat)).toBe(
            'only an agent of this machine in Full access approves its own save'
        );
        expect(await saveHeldBecause({ ...(context as object), extension: true } as never, fullChat)).toBe(
            'only an agent of this machine in Full access approves its own save'
        );
        expect(await saveHeldBecause(context, { kind: 'voice', id: 'chat-full' })).not.toBeNull();
        expect(await saveHeldBecause(context, { kind: 'extension', id: 'chat-full' })).not.toBeNull();
    });

    test('a group saved in Full access waits on what it starts', async () => {
        expect((await call('launch_new', { name: 'All', kind: 'group', members: 'dev,tests' }, 'chat-full'))[1]).toStartWith(
            'held\tIt waits for a person to approve it on this machine, since a group is approved only once every launch it starts is;'
        );
    });

    test('no mode below Full access approves, nor an agent given its work by another machine, nor a client elsewhere', async () => {
        expect((await call('launch_edit', { launch: 'tests', command: 'x' }, 'chat-auto'))[1]).toStartWith(
            'held\tIt waits for a person to approve it on this machine, since you run in auto, and only an agent in Full access approves its own save;'
        );
        const notOwn = 'held\tIt waits for a person to approve it on this machine, since only an agent of this machine in Full access approves its own save;';
        expect((await call('launch_edit', { launch: 'tests', command: 'x' }, 'chat-peer'))[1]).toStartWith(notOwn);
        const external = await toolAnswer(
            'launch_edit',
            { launch: 'tests', command: 'x' },
            externalToolCall(host, { projectId: 'p1', folder: '/tmp/p1', standing: 'node', canvasId: 'main' } as never, 'full-access')
        );
        expect(external.lines[1]).toStartWith(notOwn);
        expect(saves.map((save) => save.approve)).toEqual([false, false, false]);
    });

    test('a variable that holds a secret stays the person’s, and an unknown launch is named among what there is', async () => {
        expect((await call('launch_edit', { launch: 'dev', env: '{"TOKEN":"guess"}' }))[0]).toStartWith('refused\tsecret-variable\tTOKEN holds a secret');
        expect((await call('launch_edit', { launch: 'nope', name: 'X' }))[0]).toBe('refused\tunknown-launch\tThis project has no launch nope');
        expect(saves).toEqual([]);
    });

    test('no tool approves a launch', () => {
        expect(launchToolkit.tools.some((tool) => tool.name.includes('approv'))).toBe(false);
    });
});

describe('the launches an agent reaches', () => {
    const resolved = (id: string, overrides: Partial<ResolvedLaunch> = {}): ResolvedLaunch => ({
        projectId: 'p1',
        folder: '/tmp/p1',
        launch: { id, name: id, kind: 'service' },
        shared: false,
        cwd: '/tmp/p1',
        command: `run ${id}`,
        env: {},
        url: null,
        port: null,
        approved: true,
        ...overrides
    });

    test('start as an agent, never approving on the way, and stop without a kill', async () => {
        const options: LaunchStartOptions[] = [];
        const stops: unknown[][] = [];
        const reached = agentLaunches(
            { resolveAll: async () => [], read: unused, saveByAgent: unused },
            {
                list: () => [],
                inPlace: async (launch) => launch,
                portOf: async () => null,
                sessionOf: () => null,
                ranIn: () => null,
                start: async (_projectId, _launchId, given) => {
                    options.push(given);

                    return { outcome: 'started' };
                },
                restart: async (_projectId, _launchId, given) => {
                    options.push(given);

                    return { outcome: 'started' };
                },
                stop: async (...args) => {
                    stops.push(args);

                    return 1;
                }
            },
            async () => null,
            { ownerOf: () => undefined, takeUnheard: () => null }
        );

        await reached.start('p1', 'dev', false, null);
        await reached.start('p1', 'dev', true, 'chat-1');
        await reached.stop('p1', 'dev');

        expect(options).toEqual([
            { actor: 'agent', place: null },
            { actor: 'agent', chatId: 'chat-1', place: null }
        ]);
        expect(stops).toEqual([['p1', 'dev', {}]]);
    });

    test('a group is approved once every launch it starts is, and reads the state of this project only', async () => {
        const reached = agentLaunches(
            {
                read: unused,
                saveByAgent: unused,
                resolveAll: async () => [
                    resolved('dev', { url: 'http://localhost:5173', port: 5173 }),
                    resolved('api', { approved: false }),
                    resolved('front', { launch: { id: 'front', name: 'Front', kind: 'group', launches: ['dev', 'removed'] }, approved: false }),
                    resolved('all', { launch: { id: 'all', name: 'All', kind: 'group', launches: ['dev', 'api'] }, approved: false })
                ]
            },
            {
                list: () => [status('dev', { port: 5174 }), status('api', { projectId: 'p2' })],
                ranIn: (_projectId, launchId) => (launchId === 'dev' ? '/tmp/p1' : null),
                inPlace: async (launch) => launch,
                portOf: async () => null,
                sessionOf: (_projectId, launchId) => (launchId === 'dev' ? 'launch:p1:dev' : null),
                start: async () => ({ outcome: 'started' }),
                restart: async () => ({ outcome: 'started' }),
                stop: async () => 0
            },
            async (sessionId) => `screen of ${sessionId}`,
            { ownerOf: () => undefined, takeUnheard: () => null }
        );
        const list = await reached.list('p1');

        expect(list.map((launch) => [launch.launchId, launch.approved, launch.status?.state ?? null, launch.port])).toEqual([
            ['dev', true, 'running', 5174],
            ['api', false, null, null],
            ['front', true, null, null],
            ['all', false, null, null]
        ]);
        expect(await reached.text('p1', 'dev')).toBe('screen of launch:p1:dev');
        expect(await reached.text('p1', 'api')).toBeNull();
    });
});
