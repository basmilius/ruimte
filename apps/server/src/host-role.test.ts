import { afterEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ManualClock } from '@adecore/agents/testing';
import { EXTENSION_API_VERSION, type ServerFrame } from '@ruimte/contracts';
import { projectOverlays } from './projects/overlays.ts';
import { projectLinks } from './projects/project-file-test-helpers.ts';
import { ProjectStore } from './projects/project-store.ts';
import { bootTestDaemon, type TestDaemon } from './testing/test-daemon.ts';

let root: string;
let running: TestDaemon[] = [];

afterEach(async () => {
    for (const daemon of running) {
        await daemon.stop();
    }

    running = [];
    await rm(root, { recursive: true, force: true });
});

async function boot(hostRole: boolean): Promise<{ daemon: TestDaemon; folder: string }> {
    root = await mkdtemp(join(tmpdir(), 'ruimte-host-role-'));

    const home = join(root, 'home');
    const folder = join(root, 'shop');

    await mkdir(folder, { recursive: true });

    const builtIn = { manifest: { id: 'ruimte.fixture', name: 'Fixture', version: '0.1.0', api: EXTENSION_API_VERSION }, server: 'export default {};\n' };
    const daemon = await bootTestDaemon({
        home,
        store: new ProjectStore(home, projectLinks(), projectOverlays(home)),
        clock: new ManualClock(),
        hostRole,
        builtIns: [builtIn]
    });

    running.push(daemon);

    return { daemon, folder };
}

/* A request of the app on this computer, which holds the local secret. */
async function asOwner(daemon: TestDaemon, type: string, payload: unknown): Promise<ServerFrame> {
    const frames: ServerFrame[] = [];

    await daemon.dispatcher.handle(
        { id: 'app', access: { reachability: 'loopback', sessionId: null }, send: (frame) => frames.push(frame) },
        JSON.stringify({ id: 'request', type, payload })
    );

    return frames[0] as ServerFrame;
}

describe('a machine in the host role', () => {
    test('opens no project and goes on no account, saying why', async () => {
        const { daemon, folder } = await boot(true);

        expect(await asOwner(daemon, 'project.open', { folder })).toMatchObject({
            ok: false,
            error: { code: 'host-role', message: 'This machine only runs extensions for the app on this computer, and opens no project' }
        });
        expect(await asOwner(daemon, 'endpoint.signRegistration', { accountId: 'account-1' })).toMatchObject({
            ok: false,
            error: { code: 'host-role', message: 'This machine only runs extensions for the app on this computer, and goes on no account' }
        });
    });

    test('names a folder the app picked for its machine sources, to the app alone, and lists its built-ins', async () => {
        const { daemon, folder } = await boot(true);
        const named = await asOwner(daemon, 'extension.machineFolder', { folder });
        const { projectId } = (named as { result: { projectId: string } }).result;

        expect(projectId).toMatch(/^folder-[0-9a-f]{16}$/);
        expect(named).toMatchObject({ ok: true, result: { name: 'shop' } });
        expect(await daemon.request('extension.machineFolder', { folder })).toMatchObject({ ok: false, error: { code: 'forbidden' } });
        expect(await asOwner(daemon, 'extension.machineFolder', { folder: join(folder, 'missing') })).toMatchObject({
            ok: false,
            error: { code: 'bad-request' }
        });

        // No extension of it lists a source here, so the folder has no place, and no project was opened for it.
        expect(await asOwner(daemon, 'extension.machineList', { projectId })).toMatchObject({ ok: true, result: { candidates: [] } });
        expect(await asOwner(daemon, 'extension.list', {})).toMatchObject({
            ok: true,
            result: { extensions: [expect.objectContaining({ manifest: expect.objectContaining({ id: 'ruimte.fixture' }), provenance: 'built-in' })] }
        });
    });

    test('is a role of its own: any other machine opens projects and answers no folder request', async () => {
        const { daemon, folder } = await boot(false);

        expect(await asOwner(daemon, 'extension.machineFolder', { folder })).toMatchObject({ ok: false, error: { code: 'unknown-request' } });
        expect(await asOwner(daemon, 'project.open', { folder })).toMatchObject({ ok: true });
    });
});
