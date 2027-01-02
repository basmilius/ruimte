import { expect, test } from 'bun:test';
import { machineSettingKey } from '@ruimte/contracts/extension-storage';
import { createServerApi } from './server-api.ts';

const VALUES = { get: () => undefined, set: () => undefined, delete: () => undefined, keys: () => [] };

function coreOf(failures: string[] = [], sent: object[] = []): ReturnType<typeof createServerApi> {
    return createServerApi({
        dataFolder: '',
        platform: 'linux',
        permissions: new Set(['files.read']),
        provides: { id: 'acme.probe' },
        proposedAllowed: false,
        ask: async () => ({ ok: true, value: undefined }),
        clock: { every: () => undefined },
        send: (message) => void sent.push(message),
        storage: VALUES as never,
        secrets: VALUES as never,
        log: { info: () => undefined, error: (message, e) => void failures.push(`${message} ${(e as Error).message}`) }
    });
}

test('tells a listener that starts inside another one of each open project once, also of one that opens right after', async () => {
    const core = coreOf();
    const heard: string[] = [];
    const stop = core.server.onEvent('project.opened', () => {
        stop();
        core.server.onEvent('project.opened', ({ project }) => void heard.push(project.id));
    });

    // Both in one piece of what the machine wrote, so no microtask comes between them.
    core.deliver('project.opened', { project: { id: 'project-a' } });
    core.deliver('project.opened', { project: { id: 'project-b' } });
    await Promise.resolve();

    expect(heard.toSorted()).toEqual(['project-a', 'project-b']);
});

test('lets the machine stop watching for an event once its last listener stops, and still knows the open projects', async () => {
    const sent: object[] = [];
    const heard: string[] = [];
    const { server, deliver } = coreOf([], sent);
    const stopFirst = server.onEvent('git.changed', () => undefined);
    const stopLast = server.onEvent('git.changed', () => undefined);
    const stopOpened = server.onEvent('project.opened', () => undefined);

    deliver('project.opened', { project: { id: 'project-a' } });
    deliver('project.opened', { project: { id: 'project-b' } });
    sent.length = 0;
    stopFirst();
    stopFirst();

    expect(sent).toEqual([]);

    stopLast();
    stopLast();
    stopOpened();

    expect(sent).toEqual([{ type: 'unsubscribe', name: 'git.changed' }]);

    // Closed while nobody listened.
    deliver('project.closed', { project: { id: 'project-a' } });
    server.onEvent('project.opened', ({ project }) => void heard.push(project.id));
    await Promise.resolve();

    expect(heard).toEqual(['project-b']);
});

test('logs a listener that throws or refuses, and tells every other one', async () => {
    const failures: string[] = [];
    const heard: string[] = [];
    const core = coreOf(failures);
    const { server } = core;
    const broken = (): never => {
        throw new Error('Broken');
    };
    const refusing = async (): Promise<void> => broken();
    const { files } = server.inProject({ id: 'project-a' });

    for (const listener of [broken, refusing]) {
        server.onEvent('project.closed', listener);
        server.storage.machine.watch('count', listener);
        server.settings.watch('color', listener);
        await files.watch('notes.md', listener);
    }

    server.onEvent('project.closed', () => void heard.push('event'));
    server.storage.machine.watch('count', () => void heard.push('storage'));

    core.deliver('project.closed', { project: { id: 'project-a' } });
    core.storageChanged('count');
    core.storageChanged(machineSettingKey('color'));
    core.fileChanged(1, null);
    core.fileChanged(2, null);
    await Promise.resolve();

    expect(heard).toEqual(['event', 'storage']);
    expect(failures.toSorted()).toEqual([
        'A listener of files.watch failed: Broken',
        'A listener of files.watch failed: Broken',
        'A listener of project.closed failed: Broken',
        'A listener of project.closed failed: Broken',
        'A listener of settings.watch failed: Broken',
        'A listener of settings.watch failed: Broken',
        'A listener of storage.machine.watch failed: Broken',
        'A listener of storage.machine.watch failed: Broken'
    ]);
});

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
