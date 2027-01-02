import { beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FakeWatch } from '@adecore/agents/testing';
import { zonedTime, type AgentRoutine, type ChatInfo, type ProjectAccounts, type Routine } from '@ruimte/contracts';
import { OutboxStore, type RoutineRunEntry } from '../outbox/outbox.ts';
import { CommandApprovals } from '../sessions/command-approvals.ts';
import { tempHomes } from '../temp-home-test-helpers.ts';
import { RoutineAuthorStore, RoutineRunStore } from './routine-runs.ts';
import { RoutineStore } from './routine-store.ts';
import { digestOf, Routines, type AgentRunStart, type CommandResult, type RoutineLaunches, type RunMessage } from './routines.ts';

const ZONE = 'Europe/Amsterdam';
const PROJECT = 'p1';

let root: string;
let folder: string;
let home: string;
let now: number;
let zone: string;
let outbox: OutboxStore;
let started: AgentRunStart[];
let continued: Array<{ chatId: string; message: RunMessage }>;
let chats: Map<string, Pick<ChatInfo, 'status'> & Partial<ChatInfo>>;
let commands: Array<{ resolve: (result: CommandResult) => void; stops: number }>;
let stopped: string[];
let onDeliver: () => Promise<void>;
let launches: RoutineLaunches;
let delivered: string[];
let adapted: Array<{ chatId: string; provider: string; model: string | undefined; account: string | undefined }>;
let adaptable: boolean;
let projectAccounts: ProjectAccounts | undefined;
let logged: string[];
let heardChange: () => void;

const morning: AgentRoutine = {
    id: 'morning',
    kind: 'agent',
    title: 'Morning summary',
    prompt: 'Summarize what changed on main.',
    provider: 'claude',
    mode: 'supervised',
    schedule: { kind: 'weekly', days: [1, 2, 3, 4, 5], time: '09:00' },
    perRun: 'new',
    outputKey: 'morning-summary'
};

const nightly: Routine = { id: 'e2e', kind: 'command', title: 'Nightly e2e', command: 'bun run test', schedule: morning.schedule, outputKey: 'e2e' };

async function build(): Promise<{ routines: Routines; store: RoutineStore; runs: RoutineRunStore; approvals: CommandApprovals }> {
    outbox = new OutboxStore(home);
    await outbox.load();
    const runs = new RoutineRunStore(home);
    const authors = new RoutineAuthorStore(home);
    const approvals = new CommandApprovals(home);
    await Promise.all([runs.load(), authors.load(), approvals.load()]);
    const store = new RoutineStore({ folderOf: (projectId) => (projectId === PROJECT ? folder : null), seams: new FakeWatch() });
    const routines = new Routines({
        store,
        runs,
        authors,
        approvals,
        projects: () => Promise.resolve([{ projectId: PROJECT, name: 'ruimte', folder }]),
        outbox: {
            enqueue: async (projectId, target, work, notBefore) => {
                await outbox.put(projectId, target, work, now, notBefore ?? now);
            },
            ofKind: (kind) => outbox.ofKind(kind),
            remove: (id) => outbox.remove(id)
        },
        agents: {
            start: async (start) => {
                started.push(start);
                chats.set(start.chatId, { status: 'running', usage: { turns: 0 } as ChatInfo['usage'] });
            },
            info: (chatId) => chats.get(chatId) as ChatInfo | undefined,
            starting: () => false,
            continueIn: async (chatId, message) => {
                if (chats.get(chatId)?.status === 'running') {
                    return false;
                }
                continued.push({ chatId, message });
                return true;
            },
            exists: async (chatId) => chats.has(chatId),
            adapt: (chatId, routine, account) => {
                adapted.push({ chatId, provider: routine.provider, model: routine.selection?.model, account });
                return adaptable;
            },
            stop: async (chatId) => {
                stopped.push(chatId);
            }
        },
        accountsOf: () => projectAccounts,
        commands: {
            run: () => {
                const { promise, resolve } = Promise.withResolvers<CommandResult>();
                const command = { resolve, stops: 0 };
                commands.push(command);

                return {
                    ended: promise,
                    stop: async () => {
                        command.stops += 1;
                    }
                };
            }
        },
        launches,
        output: {
            latest: () => null,
            byRun: () => new Map(),
            deliver: async ({ requestId }) => {
                delivered.push(requestId);
                await onDeliver();
            }
        },
        machineId: 'machine',
        now: () => now,
        timeZone: () => zone,
        onChanged: () => heardChange(),
        log: (line) => logged.push(line)
    });
    return { routines, store, runs, approvals };
}

/* Resolves at the next change the routines report, which for a run that ended comes after its last write. */
function nextChange(): Promise<void> {
    return new Promise((resolve) => {
        heardChange = resolve;
    });
}

function owed(): RoutineRunEntry[] {
    return outbox.list().filter((entry): entry is RoutineRunEntry => entry.kind === 'routine-run');
}

/* What the worker does when the entry's time came: the handler runs, then the entry goes. */
async function fire(routines: Routines, entry: RoutineRunEntry): Promise<void> {
    await routines.handle(entry);
    await outbox.remove(entry.id);
}

const newHome = tempHomes('ruimte-routines-');

beforeEach(async () => {
    root = await newHome();
    folder = join(root, 'repo');
    home = join(root, 'home');
    await mkdir(folder, { recursive: true });
    // Monday 19 Oct 2026, 08:00 in Amsterdam.
    now = zonedTime(2026, 10, 19, 8, 0, ZONE);
    zone = ZONE;
    logged = [];
    heardChange = () => undefined;
    started = [];
    continued = [];
    chats = new Map();
    commands = [];
    stopped = [];
    onDeliver = async () => undefined;
    launches = { approved: async () => false, run: async () => ({ outcome: 'held' }) };
    delivered = [];
    adapted = [];
    adaptable = true;
    projectAccounts = undefined;
});

describe('the clock', () => {
    test('a person who saves a routine approves it and owes its next time', async () => {
        const { routines } = await build();
        await routines.save(PROJECT, 0, morning, false);
        const [entry] = owed();
        expect(entry?.payload.due).toBe(zonedTime(2026, 10, 19, 9, 0, ZONE));
        expect(entry?.notBefore).toBe(entry!.payload.due);
        const { routines: listed } = await routines.list(PROJECT);
        expect(listed[0]?.approved).toBe(true);
        expect(listed[0]?.next).toBe(entry!.payload.due);
    });

    test('a run on time starts the agent with where its result goes, then owes the next weekday', async () => {
        const { routines, runs } = await build();
        await routines.save(PROJECT, 0, morning, false);
        now = zonedTime(2026, 10, 19, 9, 0, ZONE);
        await fire(routines, owed()[0]!);
        expect(started).toHaveLength(1);
        // The person's prompt is the message; Ruimte's instructions ride beside it.
        expect(started[0]?.prompt).toBe(morning.prompt);
        expect(started[0]?.brief).toContain('artifact_publish key morning-summary');
        // The chat shows the published report, so the reply only sums it up.
        expect(started[0]?.brief).toContain('does not repeat its content or copy its tables');
        const [run] = runs.of(PROJECT, 'morning');
        expect(run?.kind).toBe('scheduled');
        expect(run?.chatId).toBe(started[0]!.chatId);
        expect(owed().map((entry) => entry.payload.due)).toEqual([zonedTime(2026, 10, 20, 9, 0, ZONE)]);
    });

    test('a machine that slept through three times runs once on wake and notes what it missed', async () => {
        const { routines, runs } = await build();
        await routines.save(PROJECT, 0, morning, false);
        // Thursday 22 Oct 10:12: Monday through Thursday passed while it slept.
        now = zonedTime(2026, 10, 22, 10, 12, ZONE);
        await fire(routines, owed()[0]!);
        expect(started).toHaveLength(1);
        const [run] = runs.of(PROJECT, 'morning');
        expect(run?.kind).toBe('caught-up');
        expect(run?.missed).toHaveLength(4);
        expect(owed().map((entry) => entry.payload.due)).toEqual([zonedTime(2026, 10, 23, 9, 0, ZONE)]);
    });

    test('a chat that is idle before its first turn ended is still starting, and done once it ended one', async () => {
        const { routines, runs } = await build();
        await routines.save(PROJECT, 0, morning, false);
        const { runId } = await routines.runNow(PROJECT, 'morning');
        const chatId = started[0]!.chatId;
        const idle = (turns: number) => ({ status: 'idle', usage: { turns } }) as ChatInfo;
        await routines.observe(chatId, idle(0));
        expect(runs.get(runId!)?.state).toBe('starting');
        await routines.observe(chatId, { status: 'needs-you', usage: { turns: 0 } } as ChatInfo);
        expect(runs.get(runId!)?.state).toBe('needs-you');
        await routines.observe(chatId, idle(1));
        expect(runs.get(runId!)).toMatchObject({ state: 'done', waited: true });
    });

    test("a run that ended owes the end of its chat's CLI, once, and a run still under way owes nothing", async () => {
        const { routines } = await build();
        await routines.save(PROJECT, 0, morning, false);
        const { runId } = await routines.runNow(PROJECT, 'morning');
        const chatId = started[0]!.chatId;
        const owedEnds = () => outbox.ofKind('end-run-process').map((entry) => ({ target: entry.target, payload: entry.payload }));
        await routines.observe(chatId, { status: 'needs-you', usage: { turns: 0 } } as ChatInfo);
        expect(owedEnds()).toEqual([]);
        await routines.observe(chatId, { status: 'idle', usage: { turns: 1 } } as ChatInfo);
        expect(owedEnds()).toEqual([{ target: chatId, payload: { runId: runId! } }]);
        // The chat goes on saying it is idle, and the run is no longer live.
        await routines.observe(chatId, { status: 'idle', usage: { turns: 1 } } as ChatInfo);
        expect(owedEnds()).toHaveLength(1);
    });

    test("a run that failed owes the end of its chat's CLI too", async () => {
        const { routines } = await build();
        await routines.save(PROJECT, 0, morning, false);
        await routines.runNow(PROJECT, 'morning');
        const chatId = started[0]!.chatId;
        await routines.observe(chatId, { status: 'error', usage: { turns: 0 } } as ChatInfo);
        expect(outbox.ofKind('end-run-process').map((entry) => entry.target)).toEqual([chatId]);
    });

    test('a run whose turn ended on an error failed, though its chat is idle, and the failure of an earlier run is not its own', async () => {
        const { routines, runs } = await build();
        await routines.save(PROJECT, 0, morning, false);
        const { runId } = await routines.runNow(PROJECT, 'morning');
        const chatId = started[0]!.chatId;
        const failedAt = (at: number, turns: number) => ({ status: 'idle', usage: { turns }, failure: { at, kind: 'error' } }) as ChatInfo;

        await routines.observe(chatId, failedAt(now - 1, 0));
        expect(runs.get(runId!)?.state).toBe('starting');

        await routines.observe(chatId, failedAt(now + 1, 1));
        expect(runs.get(runId!)).toMatchObject({ state: 'failed', error: 'The agent stopped with an error' });
    });

    test('a due run is skipped, never queued, while the previous one still waits on a person', async () => {
        const { routines, runs } = await build();
        await routines.save(PROJECT, 0, morning, false);
        now = zonedTime(2026, 10, 19, 9, 0, ZONE);
        await fire(routines, owed()[0]!);
        chats.set(started[0]!.chatId, { status: 'needs-you' });
        now = zonedTime(2026, 10, 20, 9, 0, ZONE);
        await fire(routines, owed()[0]!);
        expect(started).toHaveLength(1);
        const [latest] = runs.of(PROJECT, 'morning');
        expect(latest?.state).toBe('skipped');
        expect(latest?.skipped).toBe('overlap');
        expect(owed()).toHaveLength(1);
    });

    test('a run that continues the last chat says the prompt there, with the brief beside it', async () => {
        const { routines } = await build();
        await routines.save(PROJECT, 0, { ...morning, perRun: 'continue' }, false);
        now = zonedTime(2026, 10, 19, 9, 0, ZONE);
        await fire(routines, owed()[0]!);
        const chatId = started[0]!.chatId;
        chats.set(chatId, { status: 'idle', usage: { turns: 1 } as ChatInfo['usage'] });
        now = zonedTime(2026, 10, 20, 9, 0, ZONE);
        await fire(routines, owed()[0]!);
        expect(started).toHaveLength(1);
        expect(continued).toHaveLength(1);
        expect(continued[0]).toMatchObject({ chatId, message: { prompt: morning.prompt } });
        // ICU joins the date and the time with "at" on macOS and with a comma on Linux.
        expect(continued[0]?.message.brief).toMatch(/started at Tue, Oct 20(,| at) 09:00/);
    });

    test('a run that continues its chat takes the model and account of the routine as it is now, or a new chat where that one cannot', async () => {
        const { routines } = await build();
        const ongoing: AgentRoutine = { ...morning, perRun: 'continue' };
        const { rev } = await routines.save(PROJECT, 0, ongoing, false);
        await routines.runNow(PROJECT, 'morning');
        const chatId = started[0]!.chatId;
        const idle = { status: 'idle', usage: { turns: 1 } } as ChatInfo;
        chats.set(chatId, idle);
        await routines.observe(chatId, idle);

        const changed = await routines.save(PROJECT, rev, { ...ongoing, selection: { model: 'sonnet', options: {} } }, false, 'claude_work');
        await routines.runNow(PROJECT, 'morning');
        expect(adapted).toEqual([{ chatId, provider: 'claude', model: 'sonnet', account: 'claude_work' }]);
        expect(continued.map((entry) => entry.chatId)).toEqual([chatId]);
        await routines.observe(chatId, { status: 'idle', usage: { turns: 2 } } as ChatInfo);

        adaptable = false;
        await routines.save(PROJECT, changed.rev, { ...ongoing, provider: 'codex' }, false);
        await routines.runNow(PROJECT, 'morning');
        expect(continued).toHaveLength(1);
        expect(started).toHaveLength(2);
        expect(started[1]?.routine.provider).toBe('codex');
    });

    test('a run whose chat could not start fails with the reason, so the next one is no overlap', async () => {
        const { routines, runs } = await build();
        await routines.save(PROJECT, 0, morning, false, 'claude_gone');
        const { runId } = await routines.runNow(PROJECT, 'morning');
        expect(started[0]?.account).toBe('claude_gone');
        // No chat came of it, so nothing but the start itself says how it ended.
        chats.delete(started[0]!.chatId);
        expect((await routines.runNow(PROJECT, 'morning')).outcome).toBe('busy');

        await routines.startFailed(started[0]!.chatId, 'There is no account claude_gone');
        expect(runs.get(runId!)).toMatchObject({ state: 'failed', error: 'There is no account claude_gone' });
        expect((await routines.runNow(PROJECT, 'morning')).outcome).toBe('started');
    });

    test('pause owes nothing, and resume owes the next time from now, not the ones it skipped', async () => {
        const { routines } = await build();
        await routines.save(PROJECT, 0, morning, false);
        await routines.pause(PROJECT, 'morning');
        expect(owed()).toEqual([]);
        now = zonedTime(2026, 10, 21, 12, 0, ZONE);
        await routines.resume(PROJECT, 'morning');
        expect(owed().map((entry) => entry.payload.due)).toEqual([zonedTime(2026, 10, 22, 9, 0, ZONE)]);
    });

    test('a restart keeps a time that came due while the machine was off, and runs it once', async () => {
        const first = await build();
        await first.routines.save(PROJECT, 0, morning, false);
        now = zonedTime(2026, 10, 19, 11, 0, ZONE);
        const { routines, runs } = await build();
        await routines.start();
        const pending = owed();
        expect(pending.map((entry) => entry.payload.due)).toEqual([zonedTime(2026, 10, 19, 9, 0, ZONE)]);
        await fire(routines, pending[0]!);
        await fire(routines, { ...pending[0]! });
        expect(started).toHaveLength(1);
        expect(runs.of(PROJECT, 'morning')[0]?.kind).toBe('caught-up');
    });

    test('a restart settles an agent run from its chat, and fails one its chat never began, so the next run is not skipped', async () => {
        const first = await build();
        await first.routines.save(PROJECT, 0, morning, false);
        await first.routines.approve(PROJECT, 'morning', (await first.routines.list(PROJECT)).routines[0]!.digest);
        await first.routines.runNow(PROJECT, 'morning');
        const chatId = started[0]!.chatId;
        chats.set(chatId, { status: 'idle', usage: { turns: 1 } as ChatInfo['usage'] });
        const done = await build();
        await done.routines.start();
        expect(done.runs.ofChat(chatId)?.state).toBe('done');

        await done.routines.runNow(PROJECT, 'morning');
        const second = started[1]!.chatId;
        chats.delete(second);
        const { routines, runs } = await build();
        await routines.start();
        expect(runs.ofChat(second)).toMatchObject({ state: 'failed', error: 'The machine restarted during the run' });
    });

    test('a restart that cannot open the chat of a run fails the run and logs why', async () => {
        const first = await build();
        await first.routines.save(PROJECT, 0, morning, false);
        await first.routines.runNow(PROJECT, 'morning');
        spyOn(chats, 'has').mockImplementation(() => {
            throw new Error('chat-unreadable');
        });
        const { routines, runs } = await build();
        await routines.start();
        expect(runs.ofChat(started[0]!.chatId)?.state).toBe('failed');
        expect(logged).toEqual([expect.stringContaining('chat-unreadable')]);
    });

    test('a once runs at its time and owes nothing after', async () => {
        const { routines } = await build();
        const nightly: Routine = { ...morning, id: 'nightly', schedule: { kind: 'once', date: '2026-10-19', time: '22:00' } };
        await routines.save(PROJECT, 0, nightly, false);
        now = zonedTime(2026, 10, 19, 22, 0, ZONE);
        await fire(routines, owed()[0]!);
        expect(started).toHaveLength(1);
        expect(owed()).toEqual([]);
    });

    test('a once whose time has passed is not saved, by a person or an agent, and the refusal names the time here', async () => {
        const { routines } = await build();
        const past: Routine = { ...morning, schedule: { kind: 'once', date: '2020-01-01', time: '09:00' } };
        const refusal = { code: 'routines-invalid', message: expect.stringMatching(/Mon, Oct 19(,| at) 08:00 on this machine \(Europe\/Amsterdam\)/) };
        await expect(routines.save(PROJECT, 0, past, false)).rejects.toMatchObject(refusal);
        await expect(routines.saveByAgent(PROJECT, past, 'supervised', { chatId: 'chat-agent', title: 'x', at: now })).rejects.toMatchObject(refusal);
        expect((await routines.list(PROJECT)).routines).toEqual([]);
    });

    test('a once that already ran can still be changed, as long as its time stays', async () => {
        const { routines } = await build();
        const nightly: Routine = { ...morning, id: 'nightly', schedule: { kind: 'once', date: '2026-10-19', time: '22:00' } };
        const { rev } = await routines.save(PROJECT, 0, nightly, false);
        now = zonedTime(2026, 10, 20, 9, 0, ZONE);
        const saved = await routines.save(PROJECT, rev, { ...nightly, title: 'Last night' }, false);
        await expect(
            routines.save(PROJECT, saved.rev, { ...nightly, schedule: { kind: 'once', date: '2026-10-20', time: '08:00' } }, false)
        ).rejects.toMatchObject({
            code: 'routines-invalid'
        });
    });

    test('a restart fails an agent run whose turn nothing takes up again, so the next one is no overlap', async () => {
        const first = await build();
        await first.routines.save(PROJECT, 0, { ...morning, perRun: 'continue' }, false);
        await first.routines.runNow(PROJECT, 'morning');
        const chatId = started[0]!.chatId;
        chats.set(chatId, { status: 'idle', usage: { turns: 1 } as ChatInfo['usage'] });
        await first.routines.observe(chatId, chats.get(chatId) as ChatInfo);
        const second = await first.routines.runNow(PROJECT, 'morning');
        chats.set(chatId, { status: 'running', usage: { turns: 1 } as ChatInfo['usage'] });
        await first.routines.observe(chatId, chats.get(chatId) as ChatInfo);
        // The restart closed the turn without ending it, so the chat is idle with the turns it had before.
        chats.set(chatId, { status: 'idle', activeTurnId: null, usage: { turns: 1 } as ChatInfo['usage'] });
        const { routines, runs } = await build();
        await routines.start();
        expect(runs.get(second.runId!)).toMatchObject({ state: 'failed', error: 'The machine restarted during the run' });
        expect((await routines.runNow(PROJECT, 'morning')).outcome).toBe('started');
    });

    test('a restart leaves a run alone while its chat takes the turn up again or waits on what goes on', async () => {
        const goingOn: Array<Partial<ChatInfo>> = [
            { status: 'running', activeTurnId: 'turn-1' },
            { status: 'needs-you' },
            { status: 'idle', delegating: true }
        ];

        for (const info of goingOn) {
            const first = await build();
            await first.routines.save(PROJECT, (await first.routines.list(PROJECT)).revs[PROJECT]!, morning, false);
            const { runId } = await first.routines.runNow(PROJECT, 'morning');
            const chatId = started.at(-1)!.chatId;
            chats.set(chatId, { ...info, usage: { turns: 0 } as ChatInfo['usage'] } as ChatInfo);
            await first.routines.observe(chatId, chats.get(chatId) as ChatInfo);
            const { routines, runs } = await build();
            await routines.start();
            expect(runs.get(runId!)?.endedAt).toBeUndefined();
            await routines.startFailed(chatId, 'done with this case');
        }
    });

    test('after a flight west, a time owed in the old zone waits for the same time of day here', async () => {
        const { routines } = await build();
        await routines.save(PROJECT, 0, morning, false);
        zone = 'America/New_York';
        // 09:00 in Amsterdam, which is 03:00 where the machine is now.
        now = zonedTime(2026, 10, 19, 9, 0, ZONE);
        await fire(routines, owed()[0]!);
        expect(started).toEqual([]);
        expect(owed().map((entry) => entry.payload.due)).toEqual([zonedTime(2026, 10, 19, 9, 0, zone)]);
        now = zonedTime(2026, 10, 19, 9, 0, zone);
        await fire(routines, owed()[0]!);
        expect(started).toHaveLength(1);
    });

    test('after a flight east, a time owed in the old zone runs when it fires, since the day’s time passed', async () => {
        const { routines } = await build();
        await routines.save(PROJECT, 0, morning, false);
        zone = 'Asia/Tokyo';
        now = zonedTime(2026, 10, 19, 9, 0, ZONE);
        await fire(routines, owed()[0]!);
        expect(started).toHaveLength(1);
        expect(owed().map((entry) => entry.payload.due)).toEqual([zonedTime(2026, 10, 20, 9, 0, zone)]);
    });

    test('a once owed in the old zone still runs, at its time where the machine is now or at once when that passed', async () => {
        const { routines } = await build();
        const nightly: Routine = { ...morning, id: 'nightly', schedule: { kind: 'once', date: '2026-10-19', time: '22:00' } };
        await routines.save(PROJECT, 0, nightly, false);
        zone = 'America/New_York';
        now = zonedTime(2026, 10, 19, 22, 0, ZONE);
        await fire(routines, owed()[0]!);
        expect(started).toEqual([]);
        zone = 'Asia/Tokyo';
        now = zonedTime(2026, 10, 19, 22, 0, 'America/New_York');
        await fire(routines, owed()[0]!);
        expect(started).toHaveLength(1);
    });

    test('a once that came due while the machine was off runs once after the restart', async () => {
        const first = await build();
        await first.routines.save(PROJECT, 0, { ...morning, schedule: { kind: 'once', date: '2026-10-19', time: '09:00' } }, false);
        now = zonedTime(2026, 10, 19, 12, 0, ZONE);
        const { routines, runs } = await build();
        await routines.start();
        await fire(routines, owed()[0]!);
        expect(runs.of(PROJECT, 'morning')).toMatchObject([{ kind: 'caught-up' }]);
        expect(started).toHaveLength(1);
        expect(owed()).toEqual([]);
    });

    test('after a flight west, a routine of the small hours waits for its own night here and runs once', async () => {
        const { routines } = await build();
        await routines.save(PROJECT, 0, { ...morning, schedule: { kind: 'weekly', days: [1, 2, 3, 4, 5, 6, 7], time: '02:00' } }, false);
        zone = 'America/New_York';
        // 02:00 on Tuesday in Amsterdam, which is 20:00 on Monday here.
        now = zonedTime(2026, 10, 20, 2, 0, ZONE);
        await fire(routines, owed()[0]!);
        expect(started).toEqual([]);
        expect(owed().map((entry) => entry.payload.due)).toEqual([zonedTime(2026, 10, 20, 2, 0, zone)]);
    });

    test('a machine that slept through a flight west does not run a time that is still to come here', async () => {
        const first = await build();
        await first.routines.save(PROJECT, 0, morning, false);
        zone = 'America/New_York';
        now = zonedTime(2026, 10, 19, 5, 0, zone);
        await fire(first.routines, owed()[0]!);
        expect(started).toEqual([]);
        expect(owed().map((entry) => entry.payload.due)).toEqual([zonedTime(2026, 10, 19, 9, 0, zone)]);
    });

    test('after a flight east, a time that passed here stays owed through another save and a restart', async () => {
        const schedules: Routine['schedule'][] = [{ kind: 'once', date: '2026-10-19', time: '09:00' }, morning.schedule];

        for (const schedule of schedules) {
            zone = ZONE;
            now = zonedTime(2026, 10, 19, 8, 0, ZONE);
            started = [];
            const first = await build();
            const id = schedule.kind;
            const { rev } = await first.routines.save(PROJECT, (await first.routines.list(PROJECT)).revs[PROJECT]!, { ...morning, id, schedule }, false);
            zone = 'Asia/Tokyo';
            await first.routines.save(PROJECT, rev, { ...morning, id: `beside-${id}`, outputKey: `beside-${id}` }, false);
            const { routines } = await build();
            await routines.start();
            const due = zonedTime(2026, 10, 19, 9, 0, ZONE);
            const entry = owed().find((candidate) => candidate.payload.routineId === id);
            expect(entry?.payload.due).toBe(due);
            expect((await routines.get(PROJECT, id)).routine.next).toBe(due);
            now = due;
            await fire(routines, entry!);
            expect(started).toHaveLength(1);
        }
    });

    test('a time owed before a flight goes when the schedule no longer has it', async () => {
        const { routines } = await build();
        const { rev } = await routines.save(PROJECT, 0, morning, false);
        zone = 'Asia/Tokyo';
        await routines.save(PROJECT, rev, { ...morning, schedule: { ...morning.schedule, time: '10:00' } as Routine['schedule'] }, false);
        expect(owed().map((entry) => entry.payload.due)).toEqual([zonedTime(2026, 10, 20, 10, 0, zone)]);
    });

    test('a command delivers its output to Output under the run, and its exit code decides the state', async () => {
        const { routines, runs } = await build();
        await routines.save(PROJECT, 0, nightly, false);
        const result = await routines.runNow(PROJECT, 'e2e');
        expect(result.outcome).toBe('started');
        expect(runs.get(result.runId!)?.state).toBe('running');
        const ended = nextChange();
        commands[0]!.resolve({ exitCode: 1, output: new TextEncoder().encode('1 failed') });
        await ended;
        expect(delivered).toEqual([result.runId!]);
        expect(runs.get(result.runId!)?.state).toBe('failed');
    });

    test('Run now says that nothing started when the launch waits on approval or its port is taken, and tells the clients', async () => {
        const { routines } = await build();
        await routines.save(PROJECT, 0, { id: 'dev', kind: 'launch', title: 'Dev', launchId: 'dev', schedule: morning.schedule, outputKey: 'dev' }, false);
        let changes = 0;
        heardChange = () => {
            changes += 1;
        };

        expect(await routines.runNow(PROJECT, 'dev')).toEqual({ outcome: 'held' });

        launches = { approved: async () => true, run: async () => ({ outcome: 'busy' }) };
        expect(await (await build()).routines.runNow(PROJECT, 'dev')).toEqual({ outcome: 'busy' });
        expect(changes).toBe(2);
    });

    test('Run now of a routine that continues its chat is busy while somebody is in that chat', async () => {
        const { routines } = await build();
        await routines.save(PROJECT, 0, { ...morning, perRun: 'continue' }, false);
        await routines.runNow(PROJECT, 'morning');
        const { chatId } = started[0]!;
        await routines.startFailed(chatId, 'gone');

        expect(await routines.runNow(PROJECT, 'morning')).toEqual({ outcome: 'busy' });
    });

    test('a due run whose files cannot be read stays owed, and runs once they can', async () => {
        const { routines, runs } = await build();
        await routines.save(PROJECT, 0, morning, false);
        now = zonedTime(2026, 10, 19, 9, 0, ZONE);
        const newer = join(folder, '.ruimte', 'routines.json');
        await writeFile(newer, JSON.stringify({ version: 99, routines: [] }));
        await fire(routines, owed()[0]!);
        expect(started).toEqual([]);
        expect(owed().map((entry) => [entry.payload.due, entry.notBefore])).toEqual([[now, now + 60_000]]);

        await rm(newer);
        now += 60_000;
        await fire(routines, owed()[0]!);
        expect(started).toHaveLength(1);
        expect(runs.of(PROJECT, 'morning')).toHaveLength(1);
        expect(owed().map((entry) => entry.payload.due)).toEqual([zonedTime(2026, 10, 20, 9, 0, ZONE)]);
    });

    test('a time that stayed owed goes once the schedule no longer has it', async () => {
        const { routines } = await build();
        const { rev } = await routines.save(PROJECT, 0, morning, false);
        now = zonedTime(2026, 10, 19, 9, 0, ZONE);
        const broken = join(folder, '.ruimte', 'routines.json');
        await writeFile(broken, JSON.stringify({ version: 99, routines: [] }));
        await fire(routines, owed()[0]!);
        await rm(broken);
        const waiting = owed()[0]!;
        await routines.save(PROJECT, rev, { ...morning, prompt: 'Later', schedule: { ...morning.schedule, time: '18:00' } as Routine['schedule'] }, false);
        expect(owed().map((entry) => entry.payload.due)).toEqual([zonedTime(2026, 10, 19, 18, 0, ZONE)]);

        // The worker may have taken the entry up just before the save.
        now += 60_000;
        await fire(routines, waiting);
        expect(started).toEqual([]);
        expect(owed().map((entry) => entry.payload.due)).toEqual([zonedTime(2026, 10, 19, 18, 0, ZONE)]);
    });

    test.each(['shared', 'private'] as const)('a due run waits while a merge left its %s file broken', async (side) => {
        const { routines } = await build();
        await routines.save(PROJECT, 0, morning, side === 'shared');
        const file = join(folder, '.ruimte', ...(side === 'shared' ? [] : ['private']), 'routines.json');
        const whole = await readFile(file, 'utf8');
        await writeFile(file, `<<<<<<< HEAD\n${whole}=======\n{}\n>>>>>>> main\n`);
        now = zonedTime(2026, 10, 19, 9, 0, ZONE);
        await expect(routines.runNow(PROJECT, 'morning')).rejects.toMatchObject({ code: 'routines-invalid' });
        await fire(routines, owed()[0]!);
        expect(started).toEqual([]);

        // A restart reads the file for the first time, so it knows of no routine at all.
        const after = await build();
        await after.routines.start();
        await writeFile(file, whole);
        now += 60_000;
        await fire(after.routines, owed()[0]!);
        expect(started).toHaveLength(1);
    });

    test('a routine of the person themselves runs while the file the team shares is broken', async () => {
        const { routines } = await build();
        await routines.save(PROJECT, 0, morning, false);
        await writeFile(join(folder, '.ruimte', 'routines.json'), '<<<<<<< HEAD\n');
        now = zonedTime(2026, 10, 19, 9, 0, ZONE);
        await fire(routines, owed()[0]!);
        expect(started).toHaveLength(1);
    });

    test('a routine in both files waits for the shared one, which is the one that runs', async () => {
        const { routines } = await build();
        await routines.save(PROJECT, 0, morning, true);
        const own = join(folder, '.ruimte', 'private', 'routines.json');
        await writeFile(own, JSON.stringify({ ...JSON.parse(await readFile(own, 'utf8')), routines: [{ ...morning, prompt: 'Mine' }] }));
        await writeFile(join(folder, '.ruimte', 'routines.json'), '<<<<<<< HEAD\n');
        await expect(routines.runNow(PROJECT, 'morning')).rejects.toMatchObject({ code: 'routines-invalid' });
        expect(started).toEqual([]);
    });

    test('two presses of Run now at once start the command once', async () => {
        const { routines } = await build();
        await routines.save(PROJECT, 0, nightly, false);
        const answers = await Promise.all([routines.runNow(PROJECT, 'e2e'), routines.runNow(PROJECT, 'e2e')]);
        expect(answers.map((answer) => answer.outcome)).toEqual(['started', 'busy']);
        expect(commands).toHaveLength(1);
    });

    test('a run whose end cannot be written down ends all the same', async () => {
        const { routines, runs } = await build();
        await routines.save(PROJECT, 0, nightly, false);
        await routines.runNow(PROJECT, 'e2e');
        const put = spyOn(runs, 'put').mockRejectedValue(new Error('ENOSPC'));
        const ended = nextChange();
        commands[0]!.resolve({ exitCode: 0, output: new Uint8Array() });
        await ended;
        expect(put).toHaveBeenCalled();
    });

    test('a run that goes on after a limit no longer says until when, so its chat has nothing new to note', async () => {
        const { routines, runs } = await build();
        await routines.save(PROJECT, 0, morning, false);
        const { runId } = await routines.runNow(PROJECT, 'morning');
        const chatId = started[0]!.chatId;
        const usage = { turns: 0 };
        await routines.observe(chatId, { status: 'idle', usage, limit: { kind: 'usage' }, resumeAt: 123 } as ChatInfo);
        expect(runs.get(runId!)).toMatchObject({ state: 'limit', limitUntil: 123 });

        await routines.observe(chatId, { status: 'running', usage } as ChatInfo);
        const going = runs.get(runId!);
        expect(going?.state).toBe('running');
        expect(going?.limitUntil).toBeUndefined();
        await routines.observe(chatId, { status: 'running', usage } as ChatInfo);
        expect(runs.get(runId!)).toBe(going);
    });
});

describe('the files', () => {
    test('a shared file that went and comes back holds nothing of the old one', async () => {
        const { store } = await build();
        const shared = join(folder, '.ruimte', 'routines.json');
        await mkdir(join(folder, '.ruimte'), { recursive: true });
        await writeFile(shared, JSON.stringify({ version: 1, later: 'a key of a newer release', routines: [] }));
        await store.read(PROJECT);
        await rm(shared);
        const { rev } = await store.fresh(PROJECT);
        await store.put(PROJECT, rev, morning, true);
        expect(Object.keys(JSON.parse(await readFile(shared, 'utf8')))).toEqual(['version', 'routines']);
    });

    test('a file a merge left broken is never written over', async () => {
        const { store } = await build();
        const { rev } = await store.put(PROJECT, 0, morning, true);
        const shared = join(folder, '.ruimte', 'routines.json');
        await writeFile(shared, '<<<<<<< HEAD\n');
        await expect(store.put(PROJECT, rev, { ...morning, name: 'Later' }, true)).rejects.toMatchObject({ code: 'routines-invalid' });
        expect(await readFile(shared, 'utf8')).toBe('<<<<<<< HEAD\n');

        const own = join(folder, '.ruimte', 'private', 'routines.json');
        await writeFile(own, '<<<<<<< HEAD\n');
        await expect(store.setLocal(PROJECT, morning.id, { pausedAt: 1 })).rejects.toMatchObject({ code: 'routines-invalid' });
        expect(await readFile(own, 'utf8')).toBe('<<<<<<< HEAD\n');
    });

    test('a file a merge broke before the first read stays where it is and refuses a save', async () => {
        const conflicted = '<<<<<<< HEAD\n{ "version": 1 }\n=======\n{}\n>>>>>>> main\n';
        const shared = join(folder, '.ruimte', 'routines.json');
        await mkdir(join(folder, '.ruimte'), { recursive: true });
        await writeFile(shared, conflicted);
        const warned = spyOn(console, 'warn').mockImplementation(() => undefined);

        try {
            const { store } = await build();
            await expect(store.put(PROJECT, 0, morning, true)).rejects.toMatchObject({ code: 'routines-invalid' });
        } finally {
            warned.mockRestore();
        }

        expect(await readFile(shared, 'utf8')).toBe(conflicted);
    });

    test('a routine is paused while a merge left the shared file broken, which stays as it is', async () => {
        const { routines, store } = await build();
        await routines.save(PROJECT, 0, morning, true);
        const shared = join(folder, '.ruimte', 'routines.json');
        await writeFile(shared, '<<<<<<< HEAD\n');
        await routines.pause(PROJECT, morning.id);
        expect((await store.read(PROJECT)).routines[0]!.local.pausedAt).toBe(now);
        expect(owed()).toEqual([]);
        expect(await readFile(shared, 'utf8')).toBe('<<<<<<< HEAD\n');
    });

    // Windows keeps no write bit on a folder.
    test.skipIf(process.platform === 'win32')('a routine made private stays in the shared file when the private one cannot be written', async () => {
        const { store } = await build();
        const { rev } = await store.put(PROJECT, 0, morning, true);
        const own = join(folder, '.ruimte', 'private');
        await chmod(own, 0o500);
        try {
            await expect(store.put(PROJECT, rev, morning, false)).rejects.toThrow();
        } finally {
            await chmod(own, 0o700);
        }
        const { store: restarted } = await build();
        expect((await restarted.read(PROJECT)).routines.map((stored) => stored.routine.id)).toEqual(['morning']);
    });
});

describe('the account', () => {
    const accountOf = async (routines: Routines) => (await routines.list(PROJECT)).routines[0]?.local.account;

    test('is kept by a save that says nothing of it, set and cleared by one that does, and never asks for an approval', async () => {
        const { routines } = await build();
        const { rev } = await routines.save(PROJECT, 0, morning, false, 'claude_work');
        const digest = (await routines.list(PROJECT)).routines[0]!.digest;
        const kept = await routines.save(PROJECT, rev, { ...morning, title: 'Renamed' }, false);
        expect(await accountOf(routines)).toBe('claude_work');
        await routines.save(PROJECT, kept.rev, morning, false, null);
        expect(await accountOf(routines)).toBeUndefined();
        expect((await routines.list(PROJECT)).routines[0]).toMatchObject({ digest, approved: true });
    });

    test('goes with the CLI it belongs to, whoever changes that, and stays through any other change of an agent', async () => {
        const { routines } = await build();
        const madeBy = { chatId: 'chat-agent', title: 'x', at: now };
        await routines.save(PROJECT, 0, morning, false, 'claude_work');
        await routines.saveByAgent(PROJECT, { ...morning, prompt: 'Another prompt.' }, 'supervised', madeBy);
        expect(await accountOf(routines)).toBe('claude_work');
        const { rev } = await routines.saveByAgent(PROJECT, { ...morning, provider: 'codex' }, 'supervised', madeBy);
        expect(await accountOf(routines)).toBeUndefined();

        const back = await routines.save(PROJECT, rev, morning, false, 'claude_work');
        expect(await accountOf(routines)).toBe('claude_work');
        await routines.save(PROJECT, back.rev, { ...morning, provider: 'codex' }, false);
        expect(await accountOf(routines)).toBeUndefined();
    });

    test('is chosen within what the project says of accounts, which the list names per project', async () => {
        const { routines } = await build();
        expect((await routines.list()).accounts).toEqual({});
        projectAccounts = { claude: { off: ['claude_work'] } };
        expect((await routines.list()).accounts).toEqual({ [PROJECT]: { claude: { off: ['claude_work'] } } });
    });
});

describe('a stop by a person', () => {
    test('ends the run of an agent at once, whatever its chat says after', async () => {
        const { routines, runs } = await build();
        await routines.save(PROJECT, 0, morning, false);
        const { runId } = await routines.runNow(PROJECT, 'morning');
        const { chatId } = started[0]!;
        const usage = { turns: 0 };
        await routines.observe(chatId, { status: 'idle', usage, limit: { kind: 'usage' }, resumeAt: 123 } as ChatInfo);
        chats.set(chatId, { status: 'idle', usage: usage as ChatInfo['usage'], limit: { kind: 'usage' } as ChatInfo['limit'], resumeAt: 123 });

        await routines.stop(PROJECT, 'morning', runId!);
        expect(stopped).toEqual([chatId]);

        await routines.observe(chatId, { status: 'exited', usage } as ChatInfo);
        const run = runs.get(runId!);
        expect(run).toMatchObject({ state: 'failed', stopped: true, error: 'Stopped by a person', endedAt: now });
        expect(run?.limitUntil).toBeUndefined();
        expect((await routines.runNow(PROJECT, 'morning')).outcome).toBe('started');
    });

    test('keeps a routine busy until the command is gone, and delivers what it printed', async () => {
        const { routines, runs } = await build();
        await routines.save(PROJECT, 0, nightly, false);
        const { runId } = await routines.runNow(PROJECT, 'e2e');
        await routines.stop(PROJECT, 'e2e', runId!);
        expect(commands[0]!.stops).toBe(1);
        expect((await routines.runNow(PROJECT, 'e2e')).outcome).toBe('busy');

        const ended = nextChange();
        commands[0]!.resolve({ exitCode: 143, output: new TextEncoder().encode('12 pass') });
        await ended;
        expect(delivered).toEqual([runId!]);
        expect(runs.get(runId!)).toMatchObject({ state: 'failed', stopped: true, exitCode: 143, error: 'Stopped by a person' });
    });

    test('leaves the outcome of a command that ended by itself, while its output is still on its way', async () => {
        const { routines, runs } = await build();
        await routines.save(PROJECT, 0, nightly, false);
        const { runId } = await routines.runNow(PROJECT, 'e2e');
        onDeliver = () => routines.stop(PROJECT, 'e2e', runId!);

        const ended = nextChange();
        commands[0]!.resolve({ exitCode: 0, output: new TextEncoder().encode('12 pass') });
        await ended;
        expect(runs.get(runId!)).toMatchObject({ state: 'done', exitCode: 0 });
    });

    test('changes nothing of a run that ended, and refuses one of another routine', async () => {
        const { routines, runs } = await build();
        await routines.save(PROJECT, 0, morning, false);
        const { runId } = await routines.runNow(PROJECT, 'morning');
        await routines.startFailed(started[0]!.chatId, 'gone');

        await routines.stop(PROJECT, 'morning', runId!);
        expect(stopped).toEqual([]);
        expect(runs.get(runId!)?.error).toBe('gone');
        await expect(routines.stop(PROJECT, 'e2e', runId!)).rejects.toMatchObject({ code: 'routine-not-found' });
    });
});

describe('the runs of a period', () => {
    test('go back further than the list, and leave out what a removed routine ran', async () => {
        const { routines, runs } = await build();
        const { rev } = await routines.save(PROJECT, 0, morning, false);
        const day = (date: number): number => zonedTime(2026, 9, date, 9, 0, ZONE);

        for (const [runId, routineId, due] of [
            ['run-1', 'morning', day(1)],
            ['run-2', 'morning', day(7)],
            ['run-3', 'morning', day(8)],
            ['run-4', 'gone', day(2)]
        ] as const) {
            await runs.put({ runId, routineId, projectId: PROJECT, kind: 'scheduled', due, at: due, state: 'done' });
        }

        const found = await routines.runsIn({ from: day(1), to: day(8) });
        expect(found.map((run) => run.runId)).toEqual(['run-2', 'run-1']);
        expect((await routines.list()).routines[0]?.runs).toEqual([]);

        await routines.remove(PROJECT, rev, 'morning');
        expect(await routines.runsIn({ projectId: PROJECT, from: day(1), to: day(8) })).toEqual([]);
    });
});

describe('approval', () => {
    test('what a person picked in the prompt is approved with it, and a routine without picks keeps its digest', () => {
        const picked = { ...morning, picked: { references: ['canvas-1'] } };
        // As approvals on disk hold it: another digest would ask a person again for every routine they approved.
        expect(digestOf(morning)).toBe('305cedbc6e06101bf62a37878d2b4f5d');
        expect(digestOf({ ...morning, picked: undefined })).toBe(digestOf(morning));
        expect(digestOf(picked)).not.toBe(digestOf(morning));
        expect(digestOf({ ...morning, picked: { references: ['canvas-2'] } })).not.toBe(digestOf(picked));
    });

    test('a change from outside asks again, and runs nothing meanwhile', async () => {
        const { routines } = await build();
        await routines.save(PROJECT, 0, morning, true);
        const changed = { ...morning, prompt: 'Push main to production.' };
        await writeFile(join(folder, '.ruimte', 'routines.json'), JSON.stringify({ version: 1, routines: [changed] }));
        await routines.schedule(PROJECT);
        expect(owed()).toEqual([]);
        const { routines: listed } = await routines.list(PROJECT);
        expect(listed[0]?.held).toBe('outside');
        await expect(routines.approve(PROJECT, 'morning', digestOf(morning))).rejects.toMatchObject({ code: 'digest-stale' });
        expect((await routines.runNow(PROJECT, 'morning')).outcome).toBe('held');
    });

    test('an agent never approves, and never sets a mode wider than its own', async () => {
        const { routines } = await build();
        const { routine } = await routines.saveByAgent(PROJECT, { ...morning, mode: 'full-access' }, 'auto-accept-edits', {
            chatId: 'chat-agent',
            title: 'Morning summary',
            at: now
        });
        expect(routine.kind === 'agent' && routine.mode).toBe('auto-accept-edits');
        const { routines: listed } = await routines.list(PROJECT);
        expect(listed[0]?.approved).toBe(false);
        expect(listed[0]?.held).toBe('agent');
        expect(listed[0]?.madeBy?.chatId).toBe('chat-agent');
        expect(owed()).toEqual([]);
        await routines.approve(PROJECT, 'morning', listed[0]!.digest);
        expect(owed()).toHaveLength(1);
    });

    test('a declined routine leaves the approvals until it changes', async () => {
        const { routines } = await build();
        await routines.saveByAgent(PROJECT, morning, 'supervised', { chatId: 'chat-agent', title: 'x', at: now });
        const [entry] = (await routines.list(PROJECT)).routines;
        await routines.decline(PROJECT, 'morning', entry!.digest);
        expect((await routines.list(PROJECT)).routines[0]?.held).toBeUndefined();
        await routines.saveByAgent(PROJECT, { ...morning, prompt: 'Another prompt.' }, 'supervised', { chatId: 'chat-agent', title: 'x', at: now });
        expect((await routines.list(PROJECT)).routines[0]?.held).toBe('agent');
    });
});
