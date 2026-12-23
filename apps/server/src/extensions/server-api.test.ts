import { expect, test } from 'bun:test';
import { createServerApi } from './server-api.ts';

const VALUES = { get: () => undefined, set: () => undefined, delete: () => undefined, keys: () => [] };

test('a task that falls due while its last run is still going skips that turn, and runs again after it, a failed one too', async () => {
    const due: (() => Promise<void>)[] = [];
    const runs: ReturnType<typeof Promise.withResolvers<void>>[] = [];
    const failures: string[] = [];
    const { server } = createServerApi({
        dataFolder: '',
        platform: 'linux',
        permissions: new Set(['clock']),
        provides: { id: 'acme.probe' },
        proposedAllowed: false,
        ask: async () => ({ ok: true, value: undefined }),
        clock: { every: (_ms, run) => void due.push(run) },
        send: () => undefined,
        storage: VALUES as never,
        secrets: VALUES as never,
        log: { info: () => undefined, error: (message) => void failures.push(message) }
    });

    server.schedule({
        id: 'poll',
        every: '10m',
        run: () => {
            const run = Promise.withResolvers<void>();

            runs.push(run);

            return run.promise;
        }
    });

    const first = due[0]!();

    await due[0]!();

    expect(runs).toHaveLength(1);

    runs[0]!.reject(new Error('No network'));
    await first;

    expect(failures).toEqual(['poll failed:']);

    void due[0]!();

    expect(runs).toHaveLength(2);
});
