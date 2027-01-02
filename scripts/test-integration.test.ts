import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { integrationFiles, parseShard, pathWithDeveloperTools, resolveRuns, shardFiles, testRuns } from './test-integration.ts';

let root: string;
beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'ruimte-test-discovery-'));
    for (const path of [
        'apps/client/current.integration.test.ts',
        'apps/server/current.integration.test.ts',
        'apps/server/current.device.integration.test.ts',
        'apps/server/current.browser.integration.test.ts',
        'packages/npm/current.package.integration.test.ts',
        'packages/contracts/current.integration.test.ts',
        'scripts/current.integration.test.ts',
        'extensions/limits/server/current.integration.test.ts',
        'extensions/poc/board/current.integration.test.ts',
        'extensions/limits/test/host.integration.test.ts',
        'extensions/poc/board/test/host.integration.test.ts',
        'extensions/limits/node_modules/library/foreign.integration.test.ts',
        'docs/reports/old.integration.test.ts',
        'apps/client/node_modules/library/foreign.integration.test.ts',
        'apps/client/node_modules/library/foreign.device.integration.test.ts',
        'packages/npm/node_modules/library/foreign.package.integration.test.ts'
    ]) {
        const target = join(root, path);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, 'throw new Error("Must not be loaded during discovery");');
    }
});
afterAll(async () => {
    await rm(root, { recursive: true, force: true });
});

test('default integration discovery selects automatic workspace tests without loading archives, dependencies, devices or browsers', () => {
    expect(integrationFiles(root)).toEqual([
        './apps/client/current.integration.test.ts',
        './apps/server/current.integration.test.ts',
        './extensions/limits/server/current.integration.test.ts',
        './extensions/poc/board/current.integration.test.ts',
        './packages/contracts/current.integration.test.ts',
        './packages/npm/current.package.integration.test.ts',
        './scripts/current.integration.test.ts'
    ]);
});

test('core and package jobs together cover every automatic integration file exactly once', () => {
    const core = integrationFiles(root, 'core');
    const packaged = integrationFiles(root, 'package');
    expect(packaged).toEqual(['./packages/npm/current.package.integration.test.ts']);
    expect(core).not.toContain(packaged[0]!);
    expect([...core, ...packaged].sort()).toEqual(integrationFiles(root));
});

test('device discovery selects only tests that need a running simulator or device', () => {
    expect(integrationFiles(root, 'devices')).toEqual(['./apps/server/current.device.integration.test.ts']);
});

test('browser discovery selects only tests that start a real browser', () => {
    expect(integrationFiles(root, 'browsers')).toEqual(['./apps/server/current.browser.integration.test.ts']);
});

test('several files run side by side, and device tests or a single file in one process', () => {
    const three = ['./one.integration.test.ts', './two.integration.test.ts', './three.integration.test.ts'];
    const devices = ['./one.device.integration.test.ts', './two.device.integration.test.ts'];

    expect(testRuns(three, 16)).toEqual([['--parallel=2', '--no-isolate', ...three]]);
    expect(testRuns(three, 1)).toEqual([three]);
    expect(testRuns(three.slice(0, 1), 16)).toEqual([three.slice(0, 1)]);
    expect(testRuns(devices, 16)).toEqual([devices]);
});

test('a file that measures the machine waits until the others are done', () => {
    const alone = [
        './apps/desktop/src/login-path.integration.test.ts',
        './apps/server/src/processes/darwin.integration.test.ts',
        './apps/server/src/sessions/background-cwd.integration.test.ts',
        './apps/server/src/sessions/shell-editor-review.integration.test.ts',
        './apps/server/src/sessions/shell-editor.integration.test.ts',
        './apps/server/src/sessions/shell-integration.integration.test.ts'
    ];
    const others = ['./one.integration.test.ts', './two.integration.test.ts'];

    expect(testRuns([others[0]!, ...alone, others[1]!], 16)).toEqual([['--parallel=2', '--no-isolate', ...others], alone]);
    expect(testRuns(alone, 16)).toEqual([alone]);
});

test.skipIf(process.platform === 'win32')('the developer tools go right in front of their stand-ins, behind what a person put before them', () => {
    expect(pathWithDeveloperTools('/opt/homebrew/bin:/usr/bin:/bin', '/Xcode/usr/bin/git')).toBe('/opt/homebrew/bin:/Xcode/usr/bin:/usr/bin:/bin');
});

test('sharding partitions parallel and machine-measuring integration files across shards without drops or duplicates', () => {
    const files = [
        './a.integration.test.ts',
        './b.integration.test.ts',
        './c.integration.test.ts',
        './apps/desktop/src/login-path.integration.test.ts',
        './apps/server/src/sessions/shell-integration.integration.test.ts'
    ];
    const first = shardFiles(files, parseShard('1/2'));
    const second = shardFiles(files, parseShard('2/2'));

    expect([...first, ...second].sort()).toEqual([...files].sort());
    expect(first.some((file) => second.includes(file))).toBe(false);
    expect(() => parseShard('0/2')).toThrow();
    expect(() => parseShard('3/2')).toThrow();
    expect(() => resolveRuns(files, parseShard('1/2'), ['a.integration.test.ts'])).toThrow('--shard cannot be combined with file filters');
});
