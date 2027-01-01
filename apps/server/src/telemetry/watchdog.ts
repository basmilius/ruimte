import { COMPILED } from '../version.ts';
import { daemonActivity } from './activity.ts';
import { daemonState } from './daemon-state.ts';
import { LagMeter, SAMPLE_MS } from './loop-lag.ts';
import { recordLoopLag, type TelemetrySettings } from './reporter.ts';
import type { WatchdogBeat, WatchdogLag, WatchdogStart } from './watchdog-worker.ts';
import { daemonWork } from './work-board.ts';

// A worker is a module of its own in the binary, beside `main.ts`; see `scripts/compile.ts`.
const WORKER_URL = COMPILED ? './telemetry/watchdog-worker.ts' : new URL('./watchdog-worker.ts', import.meta.url).href;

/*
 * Watches the daemon's event loop from a worker, which logs a block of five seconds and reports it
 * when this build reports. A daemon that keeps its port but stops answering says so in its log.
 * Shorter stalls go to the log, and the lag of every heartbeat without a sleep to the `daemon.loop.lag` metric.
 */
export function startWatchdog(telemetry: TelemetrySettings | null): void {
    const worker = new Worker(WORKER_URL, { ref: false });
    // Recorded here and not in the worker, so the last quarter of an hour goes out with the flush at shutdown.
    worker.onmessage = (event: MessageEvent<WatchdogLag>) => recordLoopLag(event.data.lagMs);
    worker.postMessage({ telemetry, work: daemonWork.buffer } satisfies WatchdogStart);

    // The heartbeat rides on the sample timer, so the lag of a wake from sleep arrives in the beat the worker sees the sleep in.
    const meter = new LagMeter(performance.now());
    setInterval(() => {
        const lagMs = meter.sample(performance.now());

        if (lagMs === null) {
            return;
        }

        worker.postMessage({ activity: daemonActivity.recent(), state: daemonState.recent(performance.now()), lagMs } satisfies WatchdogBeat);
    }, SAMPLE_MS).unref();
}
