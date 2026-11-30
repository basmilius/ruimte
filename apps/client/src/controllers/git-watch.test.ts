import { describe, expect, test } from 'bun:test';
import { GitWatches } from '@/controllers/git-watch';
import type { Transport } from '@/transport-api/transport';

/* One machine's link that answers a watch with the status of the checkout. */
function fakeLink(): { link: Transport } {
    const link = {
        request: (type: string, payload: { cwd: string }) => {
            return Promise.resolve(type === 'git.watch' ? { status: { cwd: payload.cwd } } : {});
        },
        on: () => () => undefined,
        status: 'open',
        subscribeStatus: () => () => undefined
    } as unknown as Transport;
    return { link };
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
});
