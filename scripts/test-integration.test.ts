import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { integrationFiles, pathWithDeveloperTools, workerArgs } from './test-integration.ts';

let root: string;
beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'ruimte-test-discovery-'));
    for (const path of [
        'apps/client/current.integration.test.ts',
        'apps/server/current.integration.test.ts',
        'apps/server/current.device.integration.test.ts',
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

test('default integration discovery selects automatic workspace tests without loading archives, dependencies or devices', () => {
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

test('several files run side by side, and device tests or a single file in one process', () => {
    expect(workerArgs(['./one.integration.test.ts', './two.integration.test.ts', './three.integration.test.ts'], 16)).toEqual(['--parallel=3', '--no-isolate']);
    expect(workerArgs(integrationFiles(root), 16)).toEqual(['--parallel=4', '--no-isolate']);
    expect(workerArgs(['./one.integration.test.ts'], 16)).toEqual([]);
    expect(workerArgs(['./one.device.integration.test.ts', './two.device.integration.test.ts'], 16)).toEqual([]);
});

test.skipIf(process.platform === 'win32')('the developer tools go right in front of their stand-ins, behind what a person put before them', () => {
    expect(pathWithDeveloperTools('/opt/homebrew/bin:/usr/bin:/bin', '/Xcode/usr/bin/git')).toBe('/opt/homebrew/bin:/Xcode/usr/bin:/usr/bin:/bin');
});
