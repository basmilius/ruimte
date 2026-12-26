import type { z } from 'zod';
import { USAGE_REPORT_MAX_BYTES } from './usage-report.ts';
import { USAGE_MAX_DAYS_PER_BATCH, type USAGE_DAY_DESCRIPTION } from './usage.ts';

/* Sending finished usage days to Observatory, the same for a daemon and for the desktop shell. */

const SEND_TIMEOUT_MS = 10_000;
// A `Retry-After` is followed up to a day, so an answer that names a far moment never outlives the days it holds back.
const MAX_RETRY_AFTER_MS = 24 * 60 * 60 * 1000;

type UsagePlatform = z.infer<(typeof USAGE_DAY_DESCRIPTION)['platform']>;
type UsageArch = z.infer<(typeof USAGE_DAY_DESCRIPTION)['arch']>;

export function usagePlatformOf(platform: string): UsagePlatform {
    return platform === 'darwin' || platform === 'linux' || platform === 'win32' ? platform : 'other';
}

export function usageArchOf(arch: string): UsageArch {
    return arch === 'arm64' || arch === 'x64' ? arch : 'other';
}

/*
 * The days as batches the ingest takes, in the order they came: as many days as fit in its size, at most a week. A
 * day too large alone, which a counter of each name would still not make, goes on its own and the ingest decides.
 */
export function usageBatchesOf<Day>(days: readonly Day[]): { days: Day[] }[] {
    const batches: Day[][] = [];

    for (const day of days) {
        const last = batches.at(-1);

        if (last !== undefined && last.length < USAGE_MAX_DAYS_PER_BATCH && batchBytes([...last, day]) <= USAGE_REPORT_MAX_BYTES) {
            last.push(day);
        } else {
            batches.push([day]);
        }
    }

    return batches.map((batch) => ({ days: batch }));
}

function batchBytes(days: readonly unknown[]): number {
    return new TextEncoder().encode(JSON.stringify({ days })).byteLength;
}

/* An answer of the ingest other than 2xx; `retryAfterMs` is null without a readable `Retry-After`. */
export class UsageSendError extends Error {
    readonly status: number;
    readonly retryAfterMs: number | null;

    constructor(status: number, retryAfterMs: number | null = null) {
        super(`The usage ingest answered ${status}`);
        this.status = status;
        this.retryAfterMs = retryAfterMs;
    }
}

function retryAfterOf(response: Response): number | null {
    const seconds = Number(response.headers.get('retry-after') ?? '');

    return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, MAX_RETRY_AFTER_MS) : null;
}

/* Straight to Observatory, never with a token or a key, so nothing ties a day to an install. */
export async function sendUsageBatch(
    url: string,
    batch: { readonly days: readonly unknown[] },
    send: (url: string, init: RequestInit) => Promise<Response>
): Promise<void> {
    const response = await send(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(batch),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS)
    });

    if (!response.ok) {
        throw new UsageSendError(response.status, retryAfterOf(response));
    }
}
