import { describe, expect, test } from 'bun:test';
import { GitWatches } from '@/controllers/git-watch';
import type { Transport, TransportStatus } from '@/transport-api/transport';

/* One machine's link that answers a watch with the status of the checkout. */
function fakeLink(): { link: Transport; reopen: () => void } {
    const listeners = new Set<(status: TransportStatus) => void>();
    const link = {
        request: (type: string, payload: { cwd: string }) => {
            return Promise.resolve(type === 'git.watch' ? { status: { cwd: payload.cwd } } : {});
        },
        on: () => () => undefined,
        status: 'open',
        subscribeStatus: (listener: (status: TransportStatus) => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        }
    } as unknown as Transport;
    const reopen = (): void => {
        for (const listener of listeners) {
            listener('open');
        }
    };
    return { link, reopen };
}

describe('GitWatches', () => {
    test('a reader that joins while the watch opens shares its status, and one that joins after gets none', async () => {
        const { link } = fakeLink();
        const watches = new GitWatches(() => link);
        const panel = watches.watch('local', '/repo');
        const composer = watches.watch('local', '/repo');
        expect(await panel.answer).toEqual({ status: { cwd: '/repo' } } as never);
        expect(await composer.answer).toEqual({ status: { cwd: '/repo' } } as never);

        const tab = watches.watch('local', '/repo');
        expect(await tab.answer).toBeUndefined();
        panel.release();
        composer.release();
        tab.release();
    });

    test('a link that opens again hands every reader the status its watch answered with', async () => {
        const { link, reopen } = fakeLink();
        const watches = new GitWatches(() => link);
        const seen: unknown[] = [];
        const panel = watches.watch('local', '/repo', (answer) => seen.push(answer));
        const composer = watches.watch('local', '/repo', (answer) => seen.push(answer));
        await panel.answer;
        reopen();
        await panel.ready;
        await Promise.resolve();
        expect(seen).toEqual([{ status: { cwd: '/repo' } }, { status: { cwd: '/repo' } }]);
        panel.release();
        composer.release();
    });
});
