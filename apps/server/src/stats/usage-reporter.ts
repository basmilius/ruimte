import {
    isoWeekOf,
    sendUsageBatch,
    USAGE_MAX_COUNT,
    USAGE_MAX_STARTUP_MS,
    USAGE_REPORT_COUNTERS,
    USAGE_REPORT_TIMINGS,
    usageArchOf,
    usageBatchesOf,
    usagePlatformOf,
    UsageReportDaySchema,
    UsageSendError,
    type UsageReportBatch,
    type UsageReportDay
} from '@ruimte/pulsar';
import { median, usageIngestUrl } from '@ruimte/telemetry';
import { errorText } from '../error-text.ts';
import type { UsageCounter, UsageDayRecord } from './usage-counter.ts';

// After a failure the ingest is knocked on this often at most, however often a client lists providers.
const RETRY_MS = 10 * 60 * 1000;

/* The day as the ingest takes it, or null when it never would. */
export function usageDayOf(
    record: UsageDayRecord,
    cohortWeek: string,
    platform: string = process.platform,
    arch: string = process.arch
): UsageReportDay | null {
    const counts = Object.fromEntries(
        USAGE_REPORT_COUNTERS.flatMap((counter) => {
            const value = record.counts[counter] ?? 0;
            return value > 0 ? [[counter, Math.min(value, USAGE_MAX_COUNT)]] : [];
        })
    );
    const timings = Object.fromEntries(
        USAGE_REPORT_TIMINGS.flatMap((timing) => {
            const samples = record.timings[timing] ?? [];
            return samples.length === 0 ? [] : [[timing, timingOf(samples)]];
        })
    );
    const parsed = UsageReportDaySchema.safeParse({
        date: record.date,
        version: record.version,
        platform: usagePlatformOf(platform),
        arch: usageArchOf(arch),
        launcher: record.launcher,
        signedIn: record.signedIn,
        firstThisWeek: record.firstThisWeek,
        firstThisMonth: record.firstThisMonth,
        cohortWeek,
        ...(record.startups.length === 0 ? {} : { startupMs: timingOf(record.startups) }),
        counts,
        ...(Object.keys(timings).length === 0 ? {} : { timings })
    });
    return parsed.success ? parsed.data : null;
}

function timingOf(samples: readonly number[]): number {
    return Math.min(Math.max(Math.round(median(samples)), 1), USAGE_MAX_STARTUP_MS);
}

interface UsageReporterOptions {
    counter: UsageCounter;
    // The machine's switch; off sends nothing.
    enabled(): boolean;
    signedIn(): Promise<boolean>;
    send?: (batch: UsageReportBatch) => Promise<void>;
    now?: () => number;
}

/*
 * Sends the finished days the counter keeps, when the daemon starts and whenever a client lists the
 * providers, which is when the model catalogs are fetched too: no clock of its own. A day goes once:
 * an answer of 400 drops it as well, since it would never be taken; any other failure keeps it for
 * the next try, ten minutes on or after the ingest's `Retry-After`, until it is too old to send.
 */
export class UsageReporter {
    private readonly options: UsageReporterOptions;
    private readonly send: (batch: UsageReportBatch) => Promise<void>;
    private readonly now: () => number;
    private failedAt: number | null = null;
    private waitMs = RETRY_MS;
    private inFlight: Promise<void> | null = null;

    constructor(options: UsageReporterOptions) {
        this.options = options;
        this.send = options.send ?? ((batch) => sendUsageBatch(usageIngestUrl(), batch, fetch));
        this.now = options.now ?? Date.now;
    }

    /* One send at a time; a second caller waits for the first one's answer. */
    flush(): Promise<void> {
        this.inFlight ??= this.run().finally(() => {
            this.inFlight = null;
        });
        return this.inFlight;
    }

    private async run(): Promise<void> {
        if (!this.options.enabled()) {
            return;
        }
        const { counter } = this.options;
        counter.noteSignedIn(await this.options.signedIn().catch(() => false));
        const now = this.now();
        // A time in the future means the clock went back; that failure counts as old.
        if (this.failedAt !== null && now >= this.failedAt && now - this.failedAt < this.waitMs) {
            return;
        }
        const records = counter.finished();
        const firstDate = counter.firstDate;
        if (records.length === 0 || firstDate === null) {
            return;
        }
        const cohortWeek = isoWeekOf(firstDate);
        const days = records.flatMap((record) => {
            const day = usageDayOf(record, cohortWeek);
            return day === null ? [] : [day];
        });
        const unsendable = records.filter((record) => !days.some((day) => day.date === record.date)).map((record) => record.date);
        if (unsendable.length > 0) {
            counter.forget(unsendable);
        }
        for (const batch of usageBatchesOf(days)) {
            const dates = batch.days.map((day) => day.date);
            try {
                await this.send(batch);
                this.failedAt = null;
                counter.forget(dates);
            } catch (e) {
                // A 400 is a body the schema refuses, which sending again cannot fix; a day out of range is skipped with a 204 instead.
                if (e instanceof UsageSendError && e.status === 400) {
                    console.warn('The usage ingest refused the usage counts; they are dropped:', errorText(e));
                    counter.forget(dates);
                    continue;
                }
                this.failedAt = now;
                this.waitMs = Math.max(RETRY_MS, e instanceof UsageSendError ? (e.retryAfterMs ?? 0) : 0);
                console.warn('Could not send the usage counts; they wait for the next try:', errorText(e));
                break;
            }
        }
        await counter.persist();
    }
}
