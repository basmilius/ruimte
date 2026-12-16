import { afterAll, describe, expect, it } from 'bun:test';
import { probeDevServers } from './dev-servers.ts';

const moved = Bun.serve({ port: 0, fetch: () => new Response(null, { status: 302, headers: { location: '/login' } }) });

afterAll(async () => {
    await moved.stop(true);
});

describe('probeDevServers against a real server', () => {
    it('counts a redirect as a server without following it', async () => {
        const port = Number(moved.url.port);
        expect(await probeDevServers([port])).toEqual([{ port }]);
    });
});
