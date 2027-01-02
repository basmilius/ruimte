import { Glob } from 'bun';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { delimiter, dirname, join, sep } from 'node:path';
import { parseArgs } from 'node:util';

const SUITES = ['default', 'core', 'package', 'devices', 'browsers'] as const;
type IntegrationSuite = (typeof SUITES)[number];

const EXTENSION_HOST_TESTS = /^extensions\/(?:(?:poc|dev)\/)?[^/]+\/test\//;
const DEVICE_TEST = '.device.integration.test.ts';
const GROUPS: readonly (readonly [suffix: string, suite: IntegrationSuite])[] = [
    [DEVICE_TEST, 'devices'],
    ['.browser.integration.test.ts', 'browsers'],
    ['.package.integration.test.ts', 'package']
];
// They hold the counters of a process against `ps` and `top`, or give a real shell a second or two, which busy workers beside them skew.
const MEASURES_THE_MACHINE =
    /(?:^|\/)apps\/(?:server\/src\/(?:processes\/|sessions\/(?:background-cwd|shell-editor(?:-review)?|shell-integration)\.)|desktop\/src\/login-path\.)/;

// Most of a run waits on git and shells. Four were hardly faster, and on a Mac full of other agents' work they pushed git tests past their 5 seconds.
const MAX_WORKERS = 2;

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

                const group = GROUPS.find(([suffix]) => path.endsWith(suffix))?.[1] ?? 'core';

                return suite === 'default' ? group === 'core' || group === 'package' : group === suite;
            })
            .sort()
            .map((path) => `./${path}`)
    );
}

export interface IntegrationShard {
    index: number;
    total: number;
}

export function parseShard(value: string): IntegrationShard {
    const match = /^(\d+)\/(\d+)$/.exec(value);
    if (match === null) {
        throw new Error(`Invalid shard (expected index/total): ${value}`);
    }
    const index = Number(match[1]);
    const total = Number(match[2]);
    if (!Number.isInteger(index) || !Number.isInteger(total) || total < 1 || index < 1 || index > total) {
        throw new Error(`Invalid shard bounds: ${value}`);
    }
    return { index, total };
}

/**
 * Splits `files` across `shard.total` shards so each shard keeps a balanced share of parallel files
 * and machine-measuring files alike, covering every file once.
 */
export function shardFiles(files: readonly string[], shard: IntegrationShard): string[] {
    if (shard.total === 1) {
        return [...files];
    }
    const alone = files.filter((file) => MEASURES_THE_MACHINE.test(file));
    const together = files.filter((file) => !MEASURES_THE_MACHINE.test(file));
    const take = (list: readonly string[]): string[] => list.filter((_, i) => (i % shard.total) + 1 === shard.index);
    return [...take(together), ...take(alone)].sort();
}

/**
 * The runs that together cover `files`, one after another: most files side by side, then the ones that measure the
 * machine. Device tests share one simulator or phone, so they keep to one process.
 */
export function testRuns(files: readonly string[], cores = availableParallelism()): string[][] {
    if (files.some((file) => file.endsWith(DEVICE_TEST))) {
        return [[...files]];
    }

    const alone = files.filter((file) => MEASURES_THE_MACHINE.test(file));
    const together = files.filter((file) => !MEASURES_THE_MACHINE.test(file));
    const workers = Math.min(MAX_WORKERS, cores, together.length);

    return [workers < 2 ? together : [`--parallel=${workers}`, '--no-isolate', ...together], alone].filter((run) => run.length > 0);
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

async function runTests(args: readonly string[], env: Record<string, string | undefined>): Promise<{ code: number; stopped: boolean }> {
    const child = Bun.spawn([process.execPath, '--config=integration.bunfig.toml', 'test', '--conditions=source', ...args], {
        env,
        stdin: 'inherit',
        stdout: 'inherit',
        stderr: 'inherit'
    });
    let stopped = false;

    const interrupt = () => {
        stopped = true;
        child.kill('SIGINT');
    };

    const terminate = () => {
        stopped = true;
        child.kill('SIGTERM');
    };

    process.once('SIGINT', interrupt);
    process.once('SIGTERM', terminate);

    try {
        const code = await child.exited;

        return { code, stopped };
    } finally {
        process.off('SIGINT', interrupt);
        process.off('SIGTERM', terminate);
    }
}

export function resolveRuns(discovered: readonly string[], shard: ReturnType<typeof parseShard> | null, files: readonly string[]): string[][] {
    if (shard !== null && files.length > 0) {
        throw new Error('--shard cannot be combined with file filters.');
    }
    const selected = shard === null ? discovered : shardFiles(discovered, shard);
    // What a person names is a filter that only Bun resolves, so it may hold a file that has to run alone.
    return files.length > 0 ? [[...files]] : testRuns(selected);
}

async function main(): Promise<void> {
    const fixtureRoot = await realpath(await mkdtemp(join(tmpdir(), 'ruimte-integration-')));
    try {
        const { values, positionals: files } = parseArgs({
            args: process.argv.slice(2),
            options: { suite: { type: 'string' }, shard: { type: 'string' } },
            allowPositionals: true
        });
        const suite = values.suite ?? 'default';
        if (!(SUITES as readonly string[]).includes(suite)) {
            throw new Error(`Unknown integration suite: ${suite}`);
        }
        const shard = values.shard === undefined ? null : parseShard(values.shard);
        const discovered = integrationFiles(process.cwd(), suite as IntegrationSuite);
        const runs = resolveRuns(discovered, shard, files);
        if (runs.length === 0) {
            throw new Error('No integration tests found in apps, extensions, packages or scripts.');
        }

        const env = { ...process.env, PATH: testPath(), RUIMTE_INTEGRATION_FIXTURE_ROOT: fixtureRoot };

        for (const run of runs) {
            const { code, stopped } = await runTests(run, env);

            // A later run still goes on after a failed one, so one go shows every failure.
            if (code !== 0) {
                process.exitCode = code;
            }

            if (stopped) {
                break;
            }
        }
    } finally {
        await rm(fixtureRoot, { recursive: true, force: true });
        console.log('Integration fixtures removed.');
    }
}

if (import.meta.main) {
    await main();
}
