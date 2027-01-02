import { afterEach, beforeEach, describe, expect, setSystemTime, spyOn, test } from 'bun:test';
import type { ProcessAlert } from '@ruimte/contracts';
import { makeHarness, Recorder, type Harness } from '../sessions/test-helpers.ts';
import { ProcessMonitor } from './monitor.ts';
import { procOf } from './process-test-helpers.ts';
import { STUCK_THRESHOLDS } from './stuck.ts';

const MINUTE = 60_000;
const T0 = 1_800_000_000_000;
const DAEMON_PID = 100;
const SHELL_PID = 200;

let harness: Harness;
let token: string;
let now: number;

beforeEach(async () => {
    now = T0;
    setSystemTime(now);
    harness = await makeHarness();
    await harness.create('term-1');
    token = harness.manager.get('term-1')!.hookToken;
});

afterEach(async () => {
    await harness.cleanup();
    setSystemTime();
});

function monitorOf(memoryBytes: number = STUCK_THRESHOLDS.memoryBytes): ProcessMonitor {
    const monitor = new ProcessMonitor({
        sampler: {
            sample: () => ({
                at: now,
                awakeMs: now - T0,
                asleepMs: 0,
                processes: [procOf(1, { ppid: 0 }), procOf(DAEMON_PID), procOf(SHELL_PID, { ppid: DAEMON_PID, name: 'zsh', memory: 10 })],
                machine: { cores: 4, cpuBusy: 0, cpuTotal: 0, memoryUsed: 1000, memoryTotal: 4000, diskFree: null, diskTotal: null }
            }),
            inspect: () => null,
            commandLine: () => null
        },
        sessions: () => harness.manager.processTargets().map((session) => ({ ...session, pid: SHELL_PID })),
        chats: () => [],
        contextUrl: () => null,
        projectOf: () => null,
        reportsEnd: () => false,
        folders: async () => [],
        daemonPid: DAEMON_PID,
        uid: 501,
        thresholds: { ...STUCK_THRESHOLDS, memoryBytes }
    });
    harness.manager.onAgentHeard = (sessionId) => monitor.agentHeard(sessionId);

    return monitor;
}

function hook(event: string): Promise<string> {
    return harness.manager.applyHook('claude', token, { session_id: 'claude-1', transcript_path: null, hook_event_name: event, tool_name: 'Read' });
}

/* A reading every minute up to and including the given one, with a tool hook at each minute in `hooksAt`. */
async function run(monitor: ProcessMonitor, untilMinute: number, hooksAt: readonly number[] = []): Promise<ProcessAlert[]> {
    while (now < T0 + untilMinute * MINUTE) {
        now += MINUTE;
        setSystemTime(now);

        if (hooksAt.includes((now - T0) / MINUTE)) {
            expect(await hook('PreToolUse')).toBe('applied');
        }

        monitor.sampleNow(false);
    }

    return monitor.alerts();
}

describe('a terminal agent that repeats the same hook', () => {
    test('is silent only once ten minutes passed since the last one', async () => {
        const monitor = monitorOf();
        await hook('UserPromptSubmit');
        monitor.sampleNow(false);
        expect(await run(monitor, 18, [9])).toEqual([]);
        expect(await run(monitor, 19)).toMatchObject([{ kind: 'silent' }]);
    });

    test('is silent since the last one', async () => {
        const monitor = monitorOf();
        await hook('UserPromptSubmit');
        monitor.sampleNow(false);
        expect(await run(monitor, 31, [20])).toMatchObject([{ kind: 'silent', since: T0 + 20 * MINUTE }]);
    });

    test('gets a dismissed warning back when it falls silent again', async () => {
        const monitor = monitorOf();
        await hook('UserPromptSubmit');
        monitor.sampleNow(false);
        const [first] = await run(monitor, 11);
        monitor.dismiss(first!.id);
        expect(await run(monitor, 12)).toEqual([]);
        expect(await run(monitor, 23, [13])).toMatchObject([{ kind: 'silent', since: T0 + 13 * MINUTE }]);
    });

    test('loses its warning at the hook itself, in one update, and gets it back when it falls silent again', async () => {
        const monitor = monitorOf(5);
        await hook('UserPromptSubmit');
        monitor.sampleNow(false);
        const kindsOf = (alerts: readonly ProcessAlert[]) => alerts.filter((alert) => alert.nodeId === 'term-1').map((alert) => alert.kind);
        expect(kindsOf(await run(monitor, 11))).toEqual(['memory', 'silent']);

        const recorder = new Recorder();
        monitor.subscribe('client', recorder.sink());
        now += MINUTE;
        setSystemTime(now);
        await hook('PreToolUse');
        await hook('PreToolUse');
        expect(kindsOf(monitor.alerts())).toEqual(['memory']);
        expect(recorder.events.map((event) => event.event)).toEqual(['processes.alerts']);

        expect(kindsOf(await run(monitor, 21))).toEqual(['memory']);
        expect(kindsOf(await run(monitor, 22))).toEqual(['memory', 'silent']);
    });

    test('leaves a dismissed memory warning away', async () => {
        const monitor = monitorOf(5);
        await hook('UserPromptSubmit');
        monitor.sampleNow(false);
        const memory = monitor.alerts().find((alert) => alert.nodeId === 'term-1');
        expect(memory?.kind).toBe('memory');
        monitor.dismiss(memory!.id);
        expect((await run(monitor, 2, [1, 2])).filter((alert) => alert.nodeId === 'term-1')).toEqual([]);
    });

    test('sends no status and writes no record for each of them', async () => {
        const recorder = new Recorder();
        harness.manager.subscribe('client', recorder.sink());
        const write = spyOn(harness.agents, 'write');
        await hook('UserPromptSubmit');
        await run(monitorOf(), 3, [1, 2, 3]);
        expect(recorder.statusesOf('term-1')).toEqual(['running']);
        expect(write).toHaveBeenCalledTimes(1);
    });
});
