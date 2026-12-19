import { AsyncLocalStorage } from 'node:async_hooks';
import type { HelperRequest } from './helper-protocol.ts';

type Phase = { command: HelperRequest['command']; ms: number };
const phases = new AsyncLocalStorage<{ calls: Phase[]; finished: boolean }>();

/* Collect only command names and durations. Arguments, app names, error messages and images stay out
 * of the measurements, even on failure. The enclosing tool owns its own list across concurrent calls. */
export async function timeComputerTool(
    tool: string,
    run: (image: () => void) => Promise<string[]>,
    report: (sample: { tool: string; ms: number; phases: Phase[]; textBytes: number | null; images: number }) => void
): Promise<string[]> {
    const sample = { calls: [] as Phase[], finished: false };
    const start = performance.now();
    let images = 0;
    let lines: string[] | undefined;

    try {
        lines = await phases.run(sample, () =>
            run(() => {
                images++;
            })
        );

        return lines;
    } finally {
        // A session timer started during the call can keep this async context beyond the reply.
        sample.finished = true;

        report({
            tool,
            ms: performance.now() - start,
            phases: sample.calls,
            textBytes: lines === undefined ? null : Buffer.byteLength(lines.join('\n')),
            images
        });
    }
}

export function timeHelperCall<Result>(command: HelperRequest['command'], send: () => Promise<Result>): Promise<Result> {
    const sample = phases.getStore();

    if (!sample || sample.finished) {
        return send();
    }

    const start = performance.now();

    return send().finally(() => {
        if (!sample.finished) {
            sample.calls.push({ command, ms: performance.now() - start });
        }
    });
}
