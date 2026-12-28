import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseChangedEvent, DatabaseConnection } from '@ruimte/contracts';
import { MachineHome } from '../disk/machine-home.ts';
import { DatabaseAccessStore } from './agent-access.ts';
import { AgentDatabases } from './agent-databases.ts';
import { DatabasePasswords } from './agent-passwords.ts';
import { DatabaseChanges } from './database-changes.ts';
import { DatabaseService } from './database-service.ts';
import { FakeHelper } from './fake-helper.ts';

let root: string;
let folder: string;
let service: DatabaseService;
let agents: AgentDatabases;
let heard: { client: string; change: DatabaseChangedEvent }[];
let connections: Record<string, DatabaseConnection[]>;

function sqlite(id: string, path: string): DatabaseConnection {
    return { id, name: id, shared: false, config: { engine: 'sqlite', path } };
}

const shop = { id: 'shop', name: 'Shop', shared: false, config: { engine: 'mysql', host: 'db', user: 'root', database: 'shop' } } as DatabaseConnection;

beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'ruimte-database-changes-')));
    folder = join(root, 'repo');
    await mkdir(join(folder, 'data'), { recursive: true });
    await writeFile(join(folder, 'data', 'local.sqlite'), '');
    await symlink(folder, join(root, 'link'));
    connections = {
        p1: [shop, sqlite('local', join(root, 'link', 'data', 'local.sqlite'))],
        p2: [{ ...shop, id: 'same-server' }, sqlite('other', join(root, 'other.sqlite'))]
    };
    const helper = new FakeHelper((method) =>
        method === 'execute'
            ? {
                  result: {
                      results: [{ kind: 'done', sql: 'INSERT INTO orders VALUES (1)', affected: 1, lastInsertId: 1, elapsedMs: 1 }],
                      inTransaction: false
                  }
              }
            : undefined
    );
    service = new DatabaseService({ machineHome: new MachineHome(join(root, 'home')), start: () => helper });
    const holders: Record<string, string[]> = { p1: ['client-1', 'client-2'], p2: ['client-3'] };
    const projects = { heldProjects: () => Object.keys(holders), holdersOf: (id: string) => holders[id] ?? [] };
    const connectionsOf = async (id: string) => connections[id] ?? [];
    const changes = new DatabaseChanges({ projects, connections: { connectionsOf } });
    service.followWrites((writes, owner) => changes.announce(writes, owner));
    heard = [];
    for (const client of ['client-1', 'client-2', 'client-3']) {
        changes.subscribe(client, (event) => {
            if (event.event === 'database.changed') {
                heard.push({ client, change: event.payload });
            }
        });
    }
    const access = new DatabaseAccessStore(join(root, 'home'));
    await access.load();
    agents = new AgentDatabases({
        service,
        connections: { connectionsOf },
        projects,
        access,
        passwords: new DatabasePasswords(),
        scratchFolder: join(root, 'home', 'scratch')
    });
    await agents.setAccess('p1', 'local', 'write', 'client-1', true);
});

afterEach(async () => {
    await service.dispose();
    await rm(root, { recursive: true, force: true });
});

describe('a write to a database', () => {
    test('of an agent is told to every client of the project, with the agent', async () => {
        await agents.execute({ projectId: 'p1', folder }, 'chat-1', 'local', 'INSERT INTO orders VALUES (1)', null);

        const change = {
            projectId: 'p1',
            connectionId: 'local',
            structure: false,
            schema: 'main',
            table: 'orders',
            statement: true,
            agent: 'chat-1',
            own: false
        };
        expect(heard).toEqual([
            { client: 'client-1', change },
            { client: 'client-2', change }
        ]);
    });

    test('of an agent in a worktree says nothing about the file of the project', async () => {
        const worktree = join(root, 'worktree');
        await mkdir(join(worktree, 'data'), { recursive: true });
        await writeFile(join(worktree, 'data', 'local.sqlite'), '');
        connections.p1 = [sqlite('local', join(folder, 'data', 'local.sqlite'))];
        const place = { projectId: 'p1', folder, worktree: { path: worktree, mirrors: [{ from: folder, to: worktree }] } };

        const { file } = await agents.execute(place, 'chat-1', 'local', 'INSERT INTO orders VALUES (1)', null);

        expect(file?.place).toBe('worktree');
        expect(heard).toEqual([]);
    });

    test('of a window is told before its answer, in every project on that server, and without its password', async () => {
        const connection = { ...shop.config, password: 'hush' };
        const opened = await service.handle({ id: 'a', method: 'open', params: { connection } }, 'client-1');
        const { session } = (opened as { result: { session: string } }).result;
        const answered = service
            .handle({ id: 'b', method: 'apply', params: { session, schema: 'shop', table: 'orders', changes: [] } }, 'client-1')
            .then(() => heard.length);

        expect(await answered).toBe(3);
        // The projects are read side by side, so which of them hears it first is open.
        const told = heard.toSorted((a, b) => a.client.localeCompare(b.client));
        expect(told.map(({ client, change }) => [client, change.projectId, change.connectionId, change.own, change.statement])).toEqual([
            ['client-1', 'p1', 'shop', true, false],
            ['client-2', 'p1', 'shop', false, false],
            ['client-3', 'p2', 'same-server', false, false]
        ]);
        expect(JSON.stringify(heard)).not.toContain('hush');
    });
});
