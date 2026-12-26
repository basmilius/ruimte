import { beforeEach, describe, expect, test } from 'bun:test';
import { UsageSendError, type UsageReportBatch as UsageBatch } from '@ruimte/pulsar';
import { usageCounterAt } from './usage-counter-test-helpers.ts';
import type { UsageCounter } from './usage-counter.ts';
import { usageDayOf, UsageReporter } from './usage-reporter.ts';

const DAY = 86_400_000;
const MINUTE = 60_000;

let clock: number;
let sent: UsageBatch[];
let answer: () => Promise<void>;
let enabled: boolean;

function counterOf(): UsageCounter {
    return usageCounterAt(() => clock, 'service');
}

function reporterOf(counter: UsageCounter): UsageReporter {
    return new UsageReporter({
        counter,
        enabled: () => enabled,
        signedIn: async () => true,
        now: () => clock,
        send: (batch) => {
            sent.push(batch);
            return answer();
        }
    });
}

beforeEach(() => {
    clock = Date.parse('2026-10-14T10:00:00Z');
    sent = [];
    answer = async () => undefined;
    enabled = true;
});

describe('sending the usage counts', () => {
    test('sends the finished days once, as the ingest takes them', async () => {
        const counter = counterOf();
        const reporter = reporterOf(counter);
        counter.count('projects.opened');
        counter.startup(900);
        counter.startup(1500);
        counter.startup(1200);
        await reporter.flush();
        expect(sent).toEqual([]);

        clock += DAY;
        await reporter.flush();
        expect(sent).toHaveLength(1);
        expect(sent[0]!.days).toEqual([
            {
                date: '2026-10-14',
                version: '1.2.3',
                platform: expect.any(String),
                arch: expect.any(String),
                launcher: 'service',
                signedIn: true,
                firstThisWeek: true,
                firstThisMonth: true,
                cohortWeek: '2026-W42',
                startupMs: 1200,
                counts: { 'projects.opened': 1 }
            }
        ]);

        await reporter.flush();
        expect(sent).toHaveLength(1);
    });

    test('keeps the days after a failure and tries again ten minutes later', async () => {
        const counter = counterOf();
        const reporter = reporterOf(counter);
        counter.count('launches.run');
        clock += DAY;
        answer = () => Promise.reject(new TypeError('fetch failed'));
        await reporter.flush();
        expect(sent).toHaveLength(1);

        clock += 5 * MINUTE;
        await reporter.flush();
        expect(sent).toHaveLength(1);

        answer = () => Promise.reject(new UsageSendError(503, null));
        clock += 6 * MINUTE;
        await reporter.flush();
        expect(sent).toHaveLength(2);

        answer = async () => undefined;
        clock += 11 * MINUTE;
        await reporter.flush();
        expect(sent).toHaveLength(3);
        expect(counter.finished()).toEqual([]);
    });

    test('drops the days the ingest refused with 400', async () => {
        const counter = counterOf();
        const reporter = reporterOf(counter);
        counter.count('launches.run');
        clock += DAY;
        answer = () => Promise.reject(new UsageSendError(400, null));
        await reporter.flush();
        expect(counter.finished()).toEqual([]);
    });

    test('waits out a Retry-After longer than ten minutes, then sends again', async () => {
        const counter = counterOf();
        const reporter = reporterOf(counter);
        counter.count('launches.run');
        clock += DAY;
        answer = () => Promise.reject(new UsageSendError(429, 60 * MINUTE));
        await reporter.flush();

        answer = async () => undefined;
        clock += 30 * MINUTE;
        await reporter.flush();
        expect(sent).toHaveLength(1);

        clock += 31 * MINUTE;
        await reporter.flush();
        expect(sent).toHaveLength(2);
        expect(counter.finished()).toEqual([]);
    });

    test('sends nothing while the switch is off', async () => {
        const counter = counterOf();
        const reporter = reporterOf(counter);
        counter.count('launches.run');
        clock += DAY;
        enabled = false;
        await reporter.flush();
        expect(sent).toEqual([]);
    });
});

describe('a day as the ingest takes it', () => {
    const record = {
        date: '2026-10-14',
        version: '1.2.3',
        launcher: 'desktop' as const,
        signedIn: false,
        firstThisWeek: false,
        firstThisMonth: false,
        startups: [],
        timings: { terminalAttachMs: [40, 90, 60] },
        counts: { 'projects.opened': 250_000, 'launches.run': 0 }
    };

    test('clamps a count, leaves out zeros and maps an unknown platform', () => {
        expect(usageDayOf(record, '2026-W40', 'freebsd', 'ia32')).toMatchObject({
            platform: 'other',
            arch: 'other',
            counts: { 'projects.opened': 100_000 }
        });
        expect(usageDayOf(record, '2026-W40', 'linux', 'x64')?.startupMs).toBeUndefined();
    });

    test('is none for a version that is not a release', () => {
        expect(usageDayOf({ ...record, version: 'dev' }, '2026-W40')).toBeNull();
    });
});
