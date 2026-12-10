import { beforeEach, describe, expect, test } from 'bun:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ProcessResult, runProcess } from '@adecore/agents';
import type { ProbeResult } from '@adecore/agents/usage';
import { tempHomes } from '../temp-home-test-helpers.ts';
import { readAntigravityPlan, readAntigravityUsage } from './antigravity-plan.ts';

const FIVE_HOURS_MS = 5 * 60 * 60_000;
const WEEK_MS = 7 * 24 * 60 * 60_000;

// As agy 1.5.22 printed for a personal Google sign-in.
const USAGE = {
    conversation_id: '',
    status: 'SUCCESS',
    response: '',
    command: {
        name: 'usage',
        data: {
            groups: [
                {
                    name: 'Gemini Models',
                    buckets: [
                        {
                            id: 'gemini-weekly',
                            name: 'Weekly Limit Remaining',
                            window: 'weekly',
                            remaining_fraction: 0.4327,
                            reset_time: '2026-12-08T06:54:52Z'
                        },
                        {
                            id: 'gemini-5h',
                            name: 'Five Hour Limit Remaining',
                            window: '5h',
                            remaining_fraction: 0,
                            reset_time: '2026-12-02T20:37:12Z'
                        }
                    ]
                },
                {
                    name: 'Claude and GPT models',
                    buckets: [{ id: '3p-5h', window: '5h', remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z' }]
                }
            ]
        }
    }
};

interface Asked {
    command: readonly string[];
    env: Record<string, string | undefined> | undefined;
    timeoutMs: number | undefined;
}

let home: string;

const newHome = tempHomes('ruimte-antigravity-plan-');

beforeEach(async () => {
    home = await newHome();
});

async function signedInAs(type: string): Promise<void> {
    await mkdir(join(home, 'antigravity-acp'), { recursive: true });
    await writeFile(join(home, 'antigravity-acp', 'settings.json'), JSON.stringify({ auth: { type } }));
}

function printing(result: Partial<ProcessResult>, asked: Asked[] = []): typeof runProcess {
    return async (command, options) => {
        asked.push({ command, env: options?.env, timeoutMs: options?.timeoutMs });

        return { exitCode: 0, stdout: '', stderr: '', ...result };
    };
}

describe('the usage agy prints', () => {
    test('is a window per bucket, named after its group', () => {
        expect(readAntigravityUsage(USAGE)).toEqual({
            plan: null,
            windows: [
                {
                    id: 'gemini/gemini-weekly',
                    kind: 'weekly',
                    label: 'Weekly · Gemini',
                    used: 0.5673,
                    resetsAt: Date.parse('2026-12-08T06:54:52Z'),
                    durationMs: WEEK_MS
                },
                {
                    id: 'gemini/gemini-5h',
                    kind: 'session',
                    label: 'Session · Gemini',
                    used: 1,
                    resetsAt: Date.parse('2026-12-02T20:37:12Z'),
                    durationMs: FIVE_HOURS_MS
                },
                {
                    id: 'claude-and-gpt/3p-5h',
                    kind: 'session',
                    label: 'Session · Claude and GPT',
                    used: 0,
                    resetsAt: null,
                    durationMs: FIVE_HOURS_MS
                }
            ],
            cost: null
        });
    });

    test('has no reset for a window that has not started, which agy dates at the epoch', () => {
        const groups = [{ name: 'Gemini Models', buckets: [{ id: 'gemini-5h', window: '5h', remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z' }] }];

        expect(readAntigravityUsage({ command: { data: { groups } } })).toMatchObject({ windows: [{ used: 0, resetsAt: null, durationMs: FIVE_HOURS_MS }] });
    });

    test('keeps a window it does not know, without a length', () => {
        const groups = [{ name: 'Gemini Models', buckets: [{ id: 'gemini-monthly', window: 'monthly', remaining_fraction: 0.25 }] }];

        expect(readAntigravityUsage({ command: { data: { groups } } })).toMatchObject({
            windows: [{ id: 'gemini/gemini-monthly', kind: 'other', label: 'monthly · Gemini', used: 0.75, durationMs: null }]
        });
    });

    test('is a failed read in any other shape', () => {
        const failed: ProbeResult = { unavailable: { reason: 'failed', message: 'Antigravity returned no readable usage' } };

        expect(readAntigravityUsage(null)).toEqual(failed);
        expect(readAntigravityUsage({ status: 'SUCCESS', command: { name: 'usage', data: {} } })).toEqual(failed);
    });
});

describe('reading an Antigravity plan', () => {
    test('asks agy under the account, with its own update off', async () => {
        await signedInAs('oauth-personal');
        const asked: Asked[] = [];

        const result = await readAntigravityPlan({ GEMINI_HOME: home, PATH: '/bin' }, printing({ stdout: JSON.stringify(USAGE) }, asked));

        expect(asked).toEqual([
            { command: ['agy', 'usage', '--json'], env: { GEMINI_HOME: home, PATH: '/bin', AGY_CLI_DISABLE_AUTO_UPDATE: '1' }, timeoutMs: 30_000 }
        ]);
        expect(result).toMatchObject({ windows: [{ id: 'gemini/gemini-weekly' }, { id: 'gemini/gemini-5h' }, { id: 'claude-and-gpt/3p-5h' }] });
    });

    test('leaves an agy from before the command out of the limits, without a failure', async () => {
        const old = printing({ exitCode: 2, stderr: 'error: unexpected argument "usage"\n' });

        expect(await readAntigravityPlan({ GEMINI_HOME: home }, old)).toEqual({
            unavailable: { reason: 'not-installed', message: 'agy 1.5.22 or newer says what is left of the plan.' }
        });
    });

    test('asks to sign in when agy has no login here', async () => {
        const signedOut = printing({ exitCode: 1, stderr: 'Please sign in to continue.\n' });

        expect(await readAntigravityPlan({ GEMINI_HOME: home }, signedOut)).toEqual({
            unavailable: { reason: 'failed', message: 'Sign in to Antigravity first.' }
        });
    });

    test('asks nothing for a sign-in other than a personal one, which has no plan', async () => {
        await signedInAs('enterprise');
        const asked: Asked[] = [];

        expect(await readAntigravityPlan({ GEMINI_HOME: home }, printing({ stdout: JSON.stringify(USAGE) }, asked))).toEqual({
            unavailable: { reason: 'no-subscription', message: 'This sign-in has no plan limits.' }
        });
        expect(asked).toEqual([]);
    });

    test('asks nothing for an API key in the environment, which has no plan', async () => {
        const asked: Asked[] = [];
        const run = printing({ stdout: JSON.stringify(USAGE) }, asked);

        expect(await readAntigravityPlan({ GEMINI_HOME: home, GEMINI_API_KEY: 'key' }, run)).toEqual({
            unavailable: { reason: 'no-subscription', message: null }
        });
        expect(await readAntigravityPlan({ GEMINI_HOME: home, GOOGLE_API_KEY: 'key' }, run)).toEqual({
            unavailable: { reason: 'no-subscription', message: null }
        });
        expect(asked).toEqual([]);
    });

    test('is a failed read when agy prints anything but its usage', async () => {
        expect(await readAntigravityPlan({ GEMINI_HOME: home }, printing({ stdout: 'Usage is not available right now.\n' }))).toEqual({
            unavailable: { reason: 'failed', message: 'Antigravity returned no readable usage' }
        });
    });

    test('throws when agy fails for a reason it does not name, which the monitor reports as a failed read', async () => {
        const crashed = printing({ exitCode: 1, stderr: 'panic\n' });

        await expect(readAntigravityPlan({ GEMINI_HOME: home }, crashed)).rejects.toThrow('agy usage ended with exit code 1');
    });
});
