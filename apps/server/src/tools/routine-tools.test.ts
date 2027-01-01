import { beforeEach, describe, expect, test } from 'bun:test';
import { narrowerMode } from '@adecore/agents/providers';
import type { Routine, RoutineEntry, RoutineMadeBy, RoutineRunNowResult, RuntimeMode } from '@ruimte/contracts';
import { extensionActionCall } from '../actions/context.ts';
import { routineActions } from '../actions/routine-actions.ts';
import type { AgentHost } from '../agent-calls/host.ts';
import { ProviderRegistry } from '../providers/registry.ts';
import { agentRoutines } from '../routines/agent-host.ts';
import { RoutineError } from '../routines/routine-store.ts';
import { scheduleText } from '../routines/routine-words.ts';
import type { Routines } from '../routines/routines.ts';
import { parseSchedule } from './routine-tools.ts';
import { externalToolCall, launchReading, toolAnswer, toolCall } from './tool-test-helpers.ts';

const providers = new ProviderRegistry();

interface Saved {
    routine: Routine;
    ceiling: RuntimeMode;
    madeBy: RoutineMadeBy;
    shared: boolean;
}

let entries: RoutineEntry[];
let saves: Saved[];
let calls: string[];
let runOutcome: RoutineRunNowResult;
let callerMode: RuntimeMode;
let host: AgentHost;

function entry(routine: Routine, overrides: Partial<RoutineEntry> = {}): RoutineEntry {
    return {
        routine,
        projectId: 'p1',
        projectName: 'Ruimte',
        shared: false,
        local: {},
        digest: 'digest',
        approved: true,
        next: Date.UTC(2026, 9, 27, 8, 0),
        runs: [],
        ...overrides
    };
}

const report: Routine = {
    id: 'weekly-report',
    title: 'Weekly report',
    kind: 'agent',
    prompt: 'Summarize the week.',
    provider: 'claude',
    mode: 'supervised',
    perRun: 'new',
    schedule: { kind: 'weekly', days: [1, 2, 3, 4, 5], time: '09:00' },
    outputKey: 'weekly-report'
};

const cleanup: Routine = {
    id: 'cleanup',
    title: 'Cleanup',
    kind: 'command',
    command: 'bun run clean',
    schedule: { kind: 'once', date: '2026-10-27', time: '22:00' },
    outputKey: 'cleanup'
};

/* The part of `Routines` the tools reach, with `saveByAgent` doing what the real one does to a mode and a file. */
function fakeRoutines(): Pick<Routines, 'list' | 'saveByAgent' | 'pause' | 'resume' | 'runNow'> {
    return {
        list: async () => ({ routines: entries, revs: { p1: 3 }, timeZone: 'Europe/Amsterdam' }),
        saveByAgent: async (_projectId, routine, builtFrom, ceiling, madeBy, shared = false) => {
            const bounded = routine.kind === 'agent' ? { ...routine, mode: narrowerMode(routine.mode, ceiling) } : routine;
            const existing = entries.find((candidate) => candidate.routine.id === routine.id);
            const placed = existing?.shared ?? shared;

            if ((existing?.routine ?? null) !== builtFrom) {
                throw new RoutineError('rev-conflict', `${routine.id} is another routine now`);
            }

            saves.push({ routine: bounded, ceiling, madeBy, shared: placed });

            return { routine: bounded, rev: 4, shared: placed };
        },
        pause: async (_projectId, routineId) => {
            calls.push(`pause ${routineId}`);
        },
        resume: async (_projectId, routineId) => {
            calls.push(`resume ${routineId}`);
        },
        runNow: async (_projectId, routineId) => {
            calls.push(`run ${routineId}`);

            return runOutcome;
        }
    };
}

const launches = [launchReading('dev', { name: 'Dev server' })];

beforeEach(() => {
    entries = [
        entry(report, { runs: [{ runId: 'run-1', routineId: 'weekly-report', projectId: 'p1', kind: 'scheduled', due: 0, at: 0, state: 'done' }] }),
        entry(cleanup, { approved: false, held: 'agent', shared: true, local: { pausedAt: 5 }, next: null })
    ];
    saves = [];
    calls = [];
    runOutcome = { outcome: 'started', runId: 'run-2' };
    callerMode = 'auto-accept-edits';
    host = {
        projects: { locate: (id: string) => (id === 'chat-1' ? { projectId: 'p1', folder: '/tmp/p1', standing: 'node', canvasId: 'main' } : null) },
        starts: {
            modeOf: () => callerMode,
            accountOf: () => ({ kind: 'claude' }),
            installedAgents: async () => ['claude', 'codex'],
            provider: (kind: string) => providers.get(kind),
            preferredSelection: () => undefined
        },
        launches: { list: async () => launches },
        routines: agentRoutines(
            fakeRoutines(),
            (id) => (id === 'chat-1' ? 'Planner' : null),
            () => 1_000
        )
    } as unknown as AgentHost;
});

async function call(name: string, input: Record<string, unknown> = {}): Promise<string[]> {
    return (await toolAnswer(name, input, toolCall('chat-1', host))).lines;
}

describe('the schedule at takes', () => {
    test('reads sets of days, single days and one time, and writes each back the same way', () => {
        for (const text of ['daily 23:00', 'weekdays 09:00', 'weekends 10:30', 'mon,thu 17:00', 'once 2026-10-27 22:00']) {
            expect(scheduleText(parseSchedule(text)!)).toBe(text);
        }

        expect(parseSchedule('Thursday,Mon 7:05')).toEqual({ kind: 'weekly', days: [1, 4], time: '07:05' });
        expect(parseSchedule('tues,Sundays 7:05')).toEqual({ kind: 'weekly', days: [2, 7], time: '07:05' });
    });

    test('refuses a time past the clock, a day that is none and a date that does not exist', () => {
        for (const text of [
            'daily 24:00',
            'someday 09:00',
            'monthly 09:00',
            'mo 09:00',
            'once 2026-02-30 09:00',
            'once 2026-02-32 09:00',
            'once 2026-13-01 09:00',
            'weekdays',
            'once 2026-10-27'
        ]) {
            expect(parseSchedule(text)).toBeNull();
        }
    });

    test('reads a repeat within a day and writes it back the same way', () => {
        for (const text of ['weekdays every 1h 09:00-17:00', 'sat every 45m 07:15-12:00']) {
            expect(scheduleText(parseSchedule(text)!)).toBe(text);
        }

        expect(parseSchedule('weekdays every 1h 09:00-17:00')).toEqual({ kind: 'interval', days: [1, 2, 3, 4, 5], every: 60, from: '09:00', to: '17:00' });
        expect(scheduleText(parseSchedule('Tue every 60m 8:00-9:00')!)).toBe('tue every 1h 08:00-09:00');
    });

    test('reads a cron expression and writes it back the same way', () => {
        for (const text of ['cron */30 8-18 * * mon-fri', 'cron @daily']) {
            expect(scheduleText(parseSchedule(text)!)).toBe(text);
        }

        expect(parseSchedule('Cron  0 9  * * MON')).toEqual({ kind: 'cron', expression: '0 9 * * mon' });

        for (const text of ['cron', 'cron 0 9 * *', 'cron */5 * * * *', 'cron 0 25 * * *', 'cron 0 9 31 2 *']) {
            expect(parseSchedule(text)).toBeNull();
        }
    });

    test('refuses a repeat off the quarter hours, past half a day or with its end before its start', () => {
        for (const text of [
            'daily every 20m 09:00-17:00',
            'daily every 13h 00:00-23:00',
            'daily every 0m 09:00-17:00',
            'daily every 1h 17:00-09:00',
            'daily every 1h 09:00',
            'daily every 1x 09:00-17:00'
        ]) {
            expect(parseSchedule(text)).toBeNull();
        }
    });
});

describe('the routine tools', () => {
    test('lists every routine with its schedule, approval, pause, next time and last run', async () => {
        expect(await call('routine_list')).toEqual([
            'weekly-report\tWeekly report\tagent\tweekdays 09:00\tyes\tno\t2026-10-27T08:00:00.000Z\tdone',
            'cleanup\tCleanup\tcommand\tonce 2026-10-27 22:00\theld\tyes\t-\t-',
            'timezone\tEurope/Amsterdam'
        ]);
    });

    test('reads one routine whole, with everything an edit replaces and why its last run failed', async () => {
        const prompt = 'Summarize the week.\n\n- keep\tthe tabs';
        const command = 'bun run clean\nbun run build';
        entries = [
            entry(
                { ...report, prompt, selection: { model: 'claude-opus-5-6', options: { effort: 'max' } } },
                {
                    runs: [
                        { runId: 'run-1', routineId: 'weekly-report', projectId: 'p1', kind: 'scheduled', due: 0, at: 0, state: 'failed', error: 'No login' }
                    ]
                }
            ),
            entry({ ...cleanup, command, cwd: 'apps/site' }),
            entry({ id: 'morning', title: 'Morning', kind: 'launch', launchId: 'dev', schedule: report.schedule, outputKey: 'dev-log' })
        ];

        const agent = await call('routine_list', { routine: 'weekly-report' });
        expect(agent).toEqual(
            expect.arrayContaining([
                'schedule\tweekdays 09:00\tEurope/Amsterdam',
                'agent\tclaude',
                'model\tclaude-opus-5-6',
                'effort\tmax',
                'mode\tsupervised',
                'per_run\tnew',
                'key\tweekly-report',
                'run\trun-1\tscheduled\tfailed\t1970-01-01T00:00:00.000Z\t-\tNo login'
            ])
        );
        expect(agent.join('\n')).toEndWith(`\n\n${prompt}`);

        const shell = await call('routine_list', { routine: 'cleanup' });
        expect(shell).toContain('cwd\tapps/site');
        expect(shell.join('\n')).toEndWith(`\n\n${command}`);
        expect(await call('routine_list', { routine: 'morning' })).toEqual(expect.arrayContaining(['launch\tdev', 'key\tdev-log']));
        expect((await call('routine_list', { routine: 'gone' }))[0]).toBe('refused\troutine-not-found\tThis project has no routine gone');
    });

    test('a new routine runs an agent of the caller in supervised, in the private file, and waits for a person', async () => {
        const lines = await call('routine_new', { title: 'Nightly digest', at: 'daily 23:00', prompt: 'Digest the day.' });

        expect(lines[0]).toBe('saved\tnightly-digest\tNightly digest\tagent\tsupervised\tprivate');
        expect(lines[1]).toStartWith('held\t');
        expect(saves).toEqual([
            {
                routine: {
                    id: 'nightly-digest',
                    title: 'Nightly digest',
                    schedule: { kind: 'weekly', days: [1, 2, 3, 4, 5, 6, 7], time: '23:00' },
                    outputKey: 'nightly-digest',
                    kind: 'agent',
                    prompt: 'Digest the day.',
                    provider: 'claude',
                    mode: 'supervised',
                    perRun: 'new'
                },
                ceiling: 'auto-accept-edits',
                madeBy: { chatId: 'chat-1', title: 'Planner', at: 1_000 },
                shared: false
            }
        ]);
    });

    test('gives a new routine the next id when another one took its own while it was made', async () => {
        const list = host.routines!.list;
        const taken = { ...cleanup, id: 'nightly-digest', title: 'Nightly digest' } as Routine;
        let lists = 0;

        host.routines!.list = async (projectId) => {
            const answer = await list(projectId);

            lists += 1;

            // Right after the first look, as two creates at once see the same list.
            if (lists === 1) {
                entries = [...entries, entry(taken, {})];
            }

            return answer;
        };

        const lines = await call('routine_new', { title: 'Nightly digest', at: 'daily 23:00', prompt: 'Digest the day.' });

        expect(lines[0]).toStartWith('saved\tnightly-digest-2\t');
        expect(saves.map(({ routine }) => routine.id)).toEqual(['nightly-digest-2']);
    });

    test('names an external MCP client as the maker by the name it is read by, not by its actor id', async () => {
        await host.routines!.save('p1', report, report, 'supervised', 'external-cred-1', false, 'MCP · Hosted bot');
        expect(saves[0]!.madeBy).toEqual({ chatId: 'external-cred-1', title: 'MCP · Hosted bot', at: 1_000 });
    });

    test("an extension's routine keeps the mode it names, since the person reads it before the first run, and says which extension made it", async () => {
        const { actor, context } = extensionActionCall(host, { projectId: 'p1', folder: '/tmp/p1', standing: 'outside', canvasId: null }, 'acme.board');
        const input = { title: 'Fixer', kind: 'agent', schedule: report.schedule, prompt: 'Fix.', provider: 'claude', mode: 'full-access' } as const;

        await routineActions['routine.create']!(input, { actor, context } as never);

        expect(saves[0]).toMatchObject({ routine: { mode: 'full-access' }, madeBy: { chatId: 'extension:acme.board' }, shared: false });
    });

    test('an id that is taken gets a number, and shared puts a new routine in the shared file', async () => {
        await call('routine_new', { title: 'Weekly report', at: 'mon 09:00', prompt: 'Again.', shared: true });
        expect(saves[0]!.routine.id).toBe('weekly-report-2');
        expect(saves[0]!.shared).toBe(true);
    });

    test('a mode wider than the caller is narrowed to it, and says so', async () => {
        const lines = await call('routine_new', { title: 'Fixer', at: 'daily 08:00', prompt: 'Fix.', mode: 'full-access' });

        expect(lines[0]).toBe('saved\tfixer\tFixer\tagent\tauto-accept-edits\tprivate');
        expect(lines[2]).toBe('note\tmode full-access is wider than your own, so it runs in auto-accept-edits');
    });

    test('a client elsewhere saves a routine in the mode on its credential at most', async () => {
        const fixer = { title: 'Fixer', at: 'daily 08:00', prompt: 'Fix.', mode: 'full-access' };
        const elsewhere = (ceiling: RuntimeMode) =>
            externalToolCall(host, { projectId: 'p1', folder: '/tmp/p1', standing: 'outside', canvasId: null }, ceiling);

        // No node carries the id of a credential, so what a node would run in says nothing about it.
        callerMode = 'supervised';
        expect((await toolAnswer('routine_new', fixer, elsewhere('full-access'))).lines[0]).toBe('saved\tfixer\tFixer\tagent\tfull-access\tprivate');
        callerMode = 'full-access';
        expect((await toolAnswer('routine_new', { ...fixer, title: 'Fixer two' }, elsewhere('supervised'))).lines[0]).toBe(
            'saved\tfixer-two\tFixer two\tagent\tsupervised\tprivate'
        );
    });

    test('a command routine keeps its folder relative and inside the project', async () => {
        await call('routine_new', { title: 'Build', at: 'weekdays 18:00', kind: 'command', command: 'bun run build', cwd: '/tmp/p1/apps/site' });
        expect(saves[0]!.routine).toMatchObject({ kind: 'command', command: 'bun run build', cwd: 'apps/site' });
        expect((await call('routine_new', { title: 'Out', at: 'daily 01:00', kind: 'command', command: 'ls', cwd: '../other' }))[0]).toStartWith(
            'refused\tcwd-outside-project\t'
        );
    });

    test('a launch routine names the launch by its id, and a field of another kind is refused', async () => {
        await call('routine_new', { title: 'Morning dev', at: 'weekdays 08:30', kind: 'launch', launch: 'Dev server' });
        expect(saves[0]!.routine).toMatchObject({ kind: 'launch', launchId: 'dev' });
        expect((await call('routine_new', { title: 'Mixed', at: 'daily 08:30', kind: 'launch', launch: 'dev', prompt: 'Hi' }))[0]).toStartWith(
            'refused\twrong-kind\tprompt is for a routine of kind agent'
        );
    });

    test('an agent routine without a prompt and a schedule it cannot read are refused before anything is saved', async () => {
        expect((await call('routine_new', { title: 'Empty', at: 'daily 08:30' }))[0]).toStartWith('refused\tprompt-required\t');
        expect((await call('routine_new', { title: 'Never', at: 'sometimes', prompt: 'Hi' }))[0]).toContain('at takes');
        expect((await call('routine_new', { title: 'Busy', at: 'cron */5 * * * *', prompt: 'Hi' }))[0]).toContain(
            'at cron: it would run more often than every 15 minutes'
        );
        expect(saves).toEqual([]);
    });

    test('an edit keeps what it leaves out and the file the routine is in, and asks the person again', async () => {
        const lines = await call('routine_edit', { routine: 'cleanup', at: 'weekends 03:00' });

        expect(lines[0]).toBe('saved\tcleanup\tCleanup\tcommand\t-\tshared');
        expect(saves[0]!.routine).toEqual({ ...cleanup, schedule: { kind: 'weekly', days: [6, 7], time: '03:00' } });

        await call('routine_edit', { routine: 'cleanup', at: 'cron 0 9 * * 1-5' });

        expect(saves[1]!.routine.schedule).toEqual({ kind: 'cron', expression: '0 9 * * 1-5' });
        expect((await call('routine_edit', { routine: 'gone', title: 'X' }))[0]).toBe('refused\troutine-not-found\tThis project has no routine gone');
    });

    test('a change of effort keeps the model and its other options, and a change of model the effort where the new one has it', async () => {
        const astra = { model: 'gpt-6-astra', options: { effort: 'ultra', serviceTier: true } };
        entries = [entry({ ...report, provider: 'codex', selection: astra })];

        await call('routine_edit', { routine: 'weekly-report', effort: 'low' });
        await call('routine_edit', { routine: 'weekly-report', model: 'gpt-6.1-terra' });
        await call('routine_edit', { routine: 'weekly-report', model: 'gpt-6.1-sol' });
        await call('routine_edit', { routine: 'weekly-report', title: 'Report' });

        expect(saves.map((save) => (save.routine as Extract<Routine, { kind: 'agent' }>).selection)).toEqual([
            { model: 'gpt-6-astra', options: { effort: 'low', serviceTier: true } },
            { model: 'gpt-6.1-terra', options: { effort: 'ultra', serviceTier: false } },
            { model: 'gpt-6.1-sol', options: { effort: 'medium', serviceTier: false } },
            astra
        ]);
    });

    test('a new routine takes an effort, and one its model does not offer is refused as agent_start does', async () => {
        const digest = { title: 'Digest', at: 'daily 23:00', prompt: 'Digest the day.', model: 'claude-opus-5-6' };

        await call('routine_new', { ...digest, effort: 'max' });
        expect(saves[0]!.routine).toMatchObject({ selection: { model: 'claude-opus-5-6', options: { effort: 'max' } } });

        expect((await call('routine_new', { ...digest, effort: 'ultra' }))[0]).toStartWith(
            'refused\tunknown-choice\tultra is no reasoning effort of claude-opus-5-6'
        );
        expect((await call('routine_new', { ...digest, model: 'claude-haiku-4-5', effort: 'high' }))[0]).toStartWith('refused\tno-effort\t');
        expect((await call('routine_edit', { routine: 'cleanup', effort: 'high' }))[0]).toStartWith(
            'refused\twrong-kind\teffort is for a routine of kind agent'
        );
        expect(saves).toHaveLength(1);
    });

    test('pause and resume reach the routine; run starts only one a person approved and whose last run ended', async () => {
        expect(await call('routine_toggle', { action: 'pause', routine: 'weekly-report' })).toEqual(['paused\tweekly-report\tWeekly report']);
        expect(await call('routine_toggle', { action: 'resume', routine: 'weekly-report' })).toEqual(['resumed\tweekly-report\tWeekly report']);
        expect(await call('routine_run', { routine: 'weekly-report' })).toEqual(['started\tweekly-report\tWeekly report\trun-2']);

        runOutcome = { outcome: 'held' };
        expect((await call('routine_run', { routine: 'cleanup' }))[0]).toStartWith('refused\troutine-held\t');

        runOutcome = { outcome: 'busy' };
        expect((await call('routine_run', { routine: 'weekly-report' }))[0]).toStartWith('refused\troutine-busy\t');
        expect(calls).toEqual(['pause weekly-report', 'resume weekly-report', 'run weekly-report', 'run cleanup', 'run weekly-report']);
    });

    test('a run of an approved routine whose launch is held or cannot start names the launch, not the routine', async () => {
        entries = [entry({ id: 'dev', kind: 'launch', title: 'Dev', launchId: 'dev', schedule: cleanup.schedule, outputKey: 'dev' })];

        runOutcome = { outcome: 'held' };
        expect((await call('routine_run', { routine: 'dev' }))[0]).toStartWith('refused\troutine-held\tThe launch dev that Dev starts');

        runOutcome = { outcome: 'busy' };
        expect((await call('routine_run', { routine: 'dev' }))[0]).toContain('port');
    });

    test('a toggle approves nothing', async () => {
        expect((await call('routine_toggle', { action: 'approve', routine: 'cleanup' }))[0]).toBe(
            'refused\tbad-arguments\troutine_toggle needs action, one of pause, resume'
        );
        expect(calls).toEqual([]);
    });
});
