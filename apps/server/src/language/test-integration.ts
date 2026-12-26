import type { Diagnostic, Position } from '@adecore/lsp';
import type { LanguageServerKind } from '@ruimte/contracts';
import type { SessionEvent } from '../wire.ts';
import type { LanguageHost } from './host.ts';

/* Asks again every 100 ms until `accept` takes the answer, for a real server that gets there in its own time. */
export async function eventually<T>(what: string, run: () => Promise<T> | T, accept: (value: T) => boolean = Boolean, timeoutMs = 60_000): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    let last: unknown;
    while (Date.now() < deadline) {
        try {
            const value = await run();
            if (accept(value)) {
                return value;
            }
            last = value;
        } catch (error) {
            last = error;
        }
        await Bun.sleep(100);
    }
    throw new Error(`${what} never happened (last: ${last instanceof Error ? last.message : JSON.stringify(last)?.slice(0, 400)})`);
}

/* Waits past `indexing`, for a test that asks what only a whole index answers. */
export async function serverReady(host: LanguageHost, projectId: string, kind: LanguageServerKind): Promise<void> {
    await eventually(
        `${kind} ready`,
        async () => (await host.status(projectId)).find((status) => status.server === kind)?.state,
        (state) => state === 'ready'
    );
}

/* The diagnostics last reported for a path, by one server when it is named. */
export function diagnosticsOf(events: readonly SessionEvent[], path: string, server?: string): Diagnostic[] {
    const report = events.findLast(
        (event) => event.event === 'language.diagnostics' && event.payload.path === path && (server === undefined || event.payload.server === server)
    );
    return report?.event === 'language.diagnostics' ? (report.payload.diagnostics as Diagnostic[]) : [];
}

export function positionOf(text: string, needle: string, offset = 0): Position {
    const before = text.slice(0, text.indexOf(needle) + offset).split('\n');
    return { line: before.length - 1, character: before.at(-1)!.length };
}
