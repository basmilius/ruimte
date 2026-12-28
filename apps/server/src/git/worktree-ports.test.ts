import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WorktreePorts, type WorktreePortsOptions } from './worktree-ports.ts';

let root: string;
let answering: Set<number>;
let gone: Set<string>;

function portsWith(overrides: Partial<WorktreePortsOptions> = {}): WorktreePorts {
    return new WorktreePorts({
        path: join(root, 'worktree-ports.json'),
        denied: () => [],
        launchPorts: async () => [],
        answers: async (port) => answering.has(port),
        exists: async (path) => !gone.has(path),
        ...overrides
    });
}

beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'ruimte-ports-'));
    answering = new Set();
    gone = new Set();
});

afterEach(() => rm(root, { recursive: true, force: true }));

describe('WorktreePorts', () => {
    test('gives each worktree a port of its own and keeps it across a restart', async () => {
        const ports = portsWith();
        const [one, two] = await Promise.all([ports.portFor('p1', '/w/one'), ports.portFor('p1', '/w/two')]);

        expect(one).toEqual({ port: 4310, variable: 'PORT' });
        expect(two).toEqual({ port: 4311, variable: 'PORT' });
        expect(await portsWith().portFor('p1', '/w/two')).toEqual({ port: 4311, variable: 'PORT' });
    });

    test('passes over a port of Ruimte, of a launch and of another program', async () => {
        answering.add(4312);
        const ports = portsWith({ denied: () => [4310], launchPorts: async () => [{ port: 4311, name: 'Web' }] });

        expect(await ports.portFor('p1', '/w/one')).toEqual({ port: 4313, variable: 'PORT' });
    });

    test('says who has a port a person typed, with the next free one', async () => {
        answering.add(5000);
        const ports = portsWith({ denied: () => [4210], launchPorts: async () => [{ port: 3000, name: 'Web' }] });
        await ports.portFor('p1', '/w/one');

        expect(await ports.offer('p1', 3000)).toMatchObject({ port: 4311, taken: { by: 'launch', name: 'Web' } });
        expect(await ports.offer('p1', 4210)).toMatchObject({ taken: { by: 'ruimte' } });
        expect(await ports.offer('p1', 4310)).toMatchObject({ taken: { by: 'worktree' } });
        expect(await ports.offer('p1', 5000)).toMatchObject({ taken: { by: 'other' } });
        expect(await ports.offer('p1', 5001)).toEqual({ on: true, variable: 'PORT', port: 5001 });
        await expect(ports.requireFree('p1', 3000)).rejects.toMatchObject({ code: 'port-taken' });
    });

    test('a port comes free once its worktree is removed, also when git removed it by itself', async () => {
        const ports = portsWith();
        await ports.portFor('p1', '/w/one');
        await ports.portFor('p1', '/w/two');
        ports.forget('/w/one');
        gone.add('/w/two');

        expect(await ports.portFor('p1', '/w/three')).toEqual({ port: 4310, variable: 'PORT' });
        expect(ports.known('/w/two')).toBeUndefined();
    });

    test('a project chooses the variable, or gives its worktrees no port', async () => {
        const ports = portsWith();
        ports.save('p1', { on: true, variable: 'WEB_PORT' });
        ports.save('p2', { on: false, variable: 'PORT' });

        expect(await ports.portFor('p1', '/w/one')).toEqual({ port: 4310, variable: 'WEB_PORT' });
        expect(await ports.portFor('p2', '/w/two')).toBeNull();
    });
});
