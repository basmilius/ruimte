import { Glob } from 'bun';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { delimiter, dirname, join, sep } from 'node:path';
import { parseArgs } from 'node:util';

const SUITES = ['default', 'core', 'package', 'devices'] as const;
export type IntegrationSuite = (typeof SUITES)[number];

const EXTENSION_HOST_TESTS = /^extensions\/(?:poc\/)?[^/]+\/test\//;
const DEVICE_TEST = '.device.integration.test.ts';

// Most of a run waits on git and shells. More workers than this only make several agents' runs crowd each other out.
const MAX_WORKERS = 4;

export function integrationFiles(root: string, suite: IntegrationSuite = 'default'): string[] {
    return (
        [...new Glob('{apps,extensions,packages,scripts}/**/*.integration.test.ts').scanSync({ cwd: root, onlyFiles: true, followSymlinks: false })]
            // The scan answers in the separator of the platform; the list is read and sorted with `/`.
            .map((path) => path.split(sep).join('/'))
            .filter((path) => {
                // An extension's `test/` runs under `ruimte extension test`, against its fake host (bunfig.toml).
                if (path.split('/').includes('node_modules') || EXTENSION_HOST_TESTS.test(path)) {
                    return false;
                }
                const group = path.endsWith(DEVICE_TEST) ? 'devices' : path.endsWith('.package.integration.test.ts') ? 'package' : 'core';
                return suite === 'default' ? group === 'core' || group === 'package' : group === suite;
            })
            .sort()
            .map((path) => `./${path}`)
    );
}

/* Device tests share one simulator or phone, so they keep to one process. */
export function workerArgs(files: readonly string[], cores = availableParallelism()): string[] {
    const workers = Math.min(MAX_WORKERS, cores, files.length);

    return workers < 2 || files.some((file) => file.endsWith(DEVICE_TEST)) ? [] : [`--parallel=${workers}`, '--no-isolate'];
}

/*
 * The tools in /usr/bin that come with Xcode are stand-ins, which look up the developer folder at every start. For git
 * that takes longer than most of the commands a fixture runs, so the folder they stand in for goes in front of them.
 */
export function pathWithDeveloperTools(path: string, git: string): string {
    return path
        .split(delimiter)
        .flatMap((folder) => (folder === '/usr/bin' ? [dirname(git), folder] : [folder]))
        .join(delimiter);
}

function testPath(): string {
    const path = process.env.PATH ?? '';

    if (process.platform !== 'darwin' || Bun.which('git') !== '/usr/bin/git') {
        return path;
    }

    const found = Bun.spawnSync(['xcrun', '--find', 'git']);

    return found.success ? pathWithDeveloperTools(path, found.stdout.toString().trim()) : path;
}

async function main(): Promise<void> {
    const fixtureRoot = await realpath(await mkdtemp(join(tmpdir(), 'ruimte-integration-')));
    try {
        const { values, positionals: files } = parseArgs({
            args: process.argv.slice(2),
            options: { suite: { type: 'string' } },
            allowPositionals: true
        });
        const suite = values.suite ?? 'default';
        if (!(SUITES as readonly string[]).includes(suite)) {
            throw new Error(`Unknown integration suite: ${suite}`);
        }
        const selected = files.length > 0 ? files : integrationFiles(process.cwd(), suite as IntegrationSuite);
        if (selected.length === 0) {
            throw new Error('No integration tests found in apps, extensions, packages or scripts.');
        }

        const child = Bun.spawn([process.execPath, '--config=integration.bunfig.toml', 'test', '--conditions=source', ...workerArgs(selected), ...selected], {
            env: { ...process.env, PATH: testPath(), RUIMTE_INTEGRATION_FIXTURE_ROOT: fixtureRoot },
            stdin: 'inherit',
            stdout: 'inherit',
            stderr: 'inherit'
        });
        const interrupt = () => {
            child.kill('SIGINT');
        };
        const terminate = () => {
            child.kill('SIGTERM');
        };
        process.once('SIGINT', interrupt);
        process.once('SIGTERM', terminate);
        try {
            const code = await child.exited;

            if (code !== 0) {
                process.exitCode = code;
            }
        } finally {
            process.off('SIGINT', interrupt);
            process.off('SIGTERM', terminate);
        }
    } finally {
        await rm(fixtureRoot, { recursive: true, force: true });
        console.log('Integration fixtures removed.');
    }
}

if (import.meta.main) {
    await main();
}
