import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { CodedError } from '@adecore/agents';
import type { Cell, DatabaseResponse } from '@adecore/database/protocol';
import type { DatabaseConnection } from '@ruimte/contracts';
import { MachineHome } from '../disk/machine-home.ts';
import { DatabaseAccessStore } from './agent-access.ts';
import { AgentDatabases, type DatabasePlace } from './agent-databases.ts';
import { DatabasePasswords } from './agent-passwords.ts';
import { DatabaseService, databaseHelperPath } from './database-service.ts';

/*
 * The real helper. SQLite always; MySQL or MariaDB only against the server `RUIMTE_TEST_MYSQL_URL`
 * names (`mysql://user:password@host:port/database`), in a container that publishes that port, since
 * the Docker tunnel and discovery are tested on it too. Only tables of this test's own are written.
 */
const MYSQL_URL = process.env.RUIMTE_TEST_MYSQL_URL;

let nextId = 1;

function call(service: DatabaseService, owner: string, method: string, params: Record<string, unknown>, local = false): Promise<DatabaseResponse> {
    return service.handle({ id: `r${nextId++}`, method, params }, owner, local);
}

async function ok<T>(response: Promise<DatabaseResponse>): Promise<T> {
    const answered = await response;
    if (!answered.ok) {
        throw new Error(`${answered.error.code}: ${answered.error.message}`);
    }
    return answered.result as T;
}

/* The agents' door over the real helper, for one project whose connections are these. */
async function agentDatabases(service: DatabaseService, home: string, connections: DatabaseConnection[]) {
    const access = new DatabaseAccessStore(home);
    await access.load();
    const passwords = new DatabasePasswords();
    const agents = new AgentDatabases({
        service,
        connections: { connectionsOf: async () => connections },
        projects: { holdersOf: () => ['client-1'] },
        access,
        passwords,
        scratchFolder: join(home, 'scratch')
    });
    return { agents };
}

async function refusedWith(work: Promise<unknown>): Promise<string | null> {
    try {
        await work;
        return null;
    } catch (e) {
        if (e instanceof CodedError) {
            return e.code;
        }
        throw e;
    }
}

describe.skipIf(databaseHelperPath() === null)('the database helper on SQLite', () => {
    let root: string;
    let home: string;
    let service: DatabaseService;

    beforeAll(async () => {
        root = await realpath(await mkdtemp(join(process.env.RUIMTE_INTEGRATION_FIXTURE_ROOT ?? tmpdir(), 'database-')));
        home = join(root, 'home');
        await mkdir(home, { recursive: true });
        service = new DatabaseService({ machineHome: new MachineHome(home) });
    });

    afterAll(async () => {
        await service.dispose();
        await rm(root, { recursive: true, force: true });
    });

    test('says what real SQL wrote, and a view can tell a write from outside by the version of the file', async () => {
        const path = join(root, 'changes.sqlite');
        const written: (string | undefined)[] = [];
        service.followWrites(async (writes) => {
            written.push(...writes.map((write) => `${write.structure ? 'structure' : 'rows'} ${write.table}`));
        });
        const connection = { engine: 'sqlite', path, create: true };
        const { session: view } = await ok<{ session: string }>(call(service, 'view', 'open', { connection }));
        const { session: other } = await ok<{ session: string }>(call(service, 'other', 'open', { connection }));
        const run = (sql: string) => ok(call(service, 'other', 'execute', { session: other, sql }));
        // The statement of `apps/client/src/database/sqlite-file.ts`.
        const version = async () => {
            const sql = 'SELECT data_version FROM pragma_data_version';
            return (await ok<{ rows: Cell[][] }>(call(service, 'view', 'page', { session: view, sql, offset: 0, limit: 1 }))).rows[0]![0];
        };

        await run('CREATE TABLE proof (id INTEGER)');
        const before = await version();
        await run('SELECT * FROM proof; BEGIN; INSERT INTO proof VALUES (1)');
        expect(written).toEqual(['structure proof']);
        expect(await version()).toBe(before!);

        await run('PRAGMA foreign_keys = ON; COMMIT; SELECT 1');
        expect(written).toEqual(['structure proof', 'rows proof']);
        expect(await version()).not.toBe(before!);
        service.followWrites(() => Promise.resolve());
    });

    test('SQL cannot bypass the file grant or write inside the machine state', async () => {
        const source = join(root, 'sql-files.sqlite');
        const { session: seed } = await ok<{ session: string }>(
            call(service, 'seed', 'open', { connection: { engine: 'sqlite', path: source, create: true } }, true)
        );
        await ok(call(service, 'seed', 'execute', { session: seed, sql: 'CREATE TABLE proof (id INTEGER); INSERT INTO proof VALUES (1);' }));
        await ok(call(service, 'seed', 'close', { session: seed }));

        for (const local of [false, true]) {
            for (const readOnly of [false, true]) {
                const owner = `file-policy-${local}-${readOnly}`;
                const { session } = await ok<{ session: string }>(
                    call(service, owner, 'open', { connection: { engine: 'sqlite', path: source, readOnly } }, local)
                );
                const target = join(home, `${owner}.sqlite`);
                const response = await call(
                    service,
                    owner,
                    'export',
                    {
                        session,
                        path: target,
                        source: { kind: 'query', sql: 'SELECT * FROM proof' },
                        format: 'sql'
                    },
                    local
                );

                expect(response).toMatchObject({ ok: false, error: { code: 'forbidden' } });

                const result = await ok<{ results: { kind: string }[] }>(
                    call(
                        service,
                        owner,
                        'execute',
                        {
                            session,
                            sql: `PRAGMA query_only=0; VACUUM INTO '${target.replaceAll("'", "''")}';`
                        },
                        local
                    )
                );

                expect(result.results.some((item) => item.kind === 'error')).toBe(true);
                expect(await Bun.file(target).exists()).toBe(false);

                const allowed = join(root, `${owner}.csv`);
                const exported = await call(
                    service,
                    owner,
                    'export',
                    {
                        session,
                        path: allowed,
                        source: { kind: 'query', sql: 'SELECT * FROM proof' },
                        format: 'csv'
                    },
                    local
                );

                if (local) {
                    expect(exported).toMatchObject({ ok: true });
                    expect(await readFile(allowed, 'utf8')).toContain('1');
                } else {
                    expect(exported).toMatchObject({ ok: false, error: { code: 'forbidden' } });
                }

                await service.release(owner);
            }
        }
    });

    test("an agent opens the file in its own worktree, which lies in the machine's own folder", async () => {
        const project = join(root, 'worktree-project');
        const worktree = join(home, 'worktrees', 'repo', 'fix');
        const file = join(project, 'app.sqlite');
        const own = join(worktree, 'app.sqlite');

        for (const [path, value] of [
            [file, 'project'],
            [own, 'worktree']
        ] as const) {
            await mkdir(dirname(path), { recursive: true });
            const { session } = await ok<{ session: string }>(
                call(service, 'seed-worktree', 'open', { connection: { engine: 'sqlite', path, create: true } }, true)
            );
            await ok(call(service, 'seed-worktree', 'execute', { session, sql: `CREATE TABLE place (name TEXT); INSERT INTO place VALUES ('${value}');` }));
            await ok(call(service, 'seed-worktree', 'close', { session }));
        }

        const { agents } = await agentDatabases(service, home, [{ id: 'app', name: 'App', shared: false, config: { engine: 'sqlite', path: file } }]);
        const place: DatabasePlace = { projectId: 'p1', folder: project, worktree: { path: worktree, mirrors: [{ from: project, to: worktree }] } };
        const query = await agents.query(place, 'chat-1', 'app', 'SELECT name FROM place', { schema: null, limit: 10 });

        expect(query.result.rows).toEqual([['worktree']]);
        expect(query.file).toEqual({ path: own, place: 'worktree' });
    });

    test('an agent reads through a read-only session and writes only where a person allowed it', async () => {
        const project = join(root, 'project');
        await mkdir(project, { recursive: true });
        const file = join(project, 'agent.sqlite');
        const { session } = await ok<{ session: string }>(
            call(service, 'client-9', 'open', { connection: { engine: 'sqlite', path: file, create: true } }, true)
        );
        await ok(
            call(service, 'client-9', 'execute', {
                session,
                sql: 'CREATE TABLE orders (id INTEGER PRIMARY KEY, total REAL NOT NULL); INSERT INTO orders (total) VALUES (500), (1500), (2500), (750);'
            })
        );
        await service.release('client-9');
        const place: DatabasePlace = { projectId: 'p1', folder: project };
        const { agents } = await agentDatabases(service, home, [{ id: 'shop', name: 'Shop', shared: false, config: { engine: 'sqlite', path: file } }]);

        const query = await agents.query(place, 'chat-1', 'shop', 'SELECT id, total FROM orders WHERE total > 1000 ORDER BY id DESC', {
            schema: null,
            limit: 10
        });
        expect(query.result.rows).toEqual([
            [3, 2500],
            [2, 1500]
        ]);
        expect(await refusedWith(agents.query(place, 'chat-1', 'shop', 'DELETE FROM orders', { schema: null, limit: 10 }))).toBe('unsupported');
        expect(
            await refusedWith(agents.query(place, 'chat-1', 'shop', 'WITH gone AS (SELECT 1) DELETE FROM orders', { schema: null, limit: 10 }))
        ).not.toBeNull();
        expect(await refusedWith(agents.execute(place, 'chat-1', 'shop', 'DELETE FROM orders', null))).toBe('database-write-off');
        expect((await agents.query(place, 'chat-1', 'shop', 'SELECT COUNT(*) AS n FROM orders', { schema: null, limit: 1 })).result.rows).toEqual([[4]]);

        await agents.setAccess('p1', 'shop', 'write', 'client-1', true);
        const executed = await agents.execute(place, 'chat-1', 'shop', 'DELETE FROM orders WHERE total < 1000; SELECT COUNT(*) AS n FROM orders', null);
        expect(executed.results.map((result) => result.kind)).toEqual(['done', 'rows']);
        expect(executed.results[0]).toMatchObject({ affected: 2 });
        expect(executed.results[1]).toMatchObject({ rows: [[2]] });
    });
});

describe.skipIf(!MYSQL_URL || databaseHelperPath() === null)('the database helper on MySQL or MariaDB', () => {
    const url = new URL(MYSQL_URL ?? 'mysql://localhost');
    const database = decodeURIComponent(url.pathname.slice(1));
    const account = { user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), database };
    const table = `ruimte_it_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;
    let root: string;
    let service: DatabaseService;
    let session: string;

    beforeAll(async () => {
        root = await realpath(await mkdtemp(join(process.env.RUIMTE_INTEGRATION_FIXTURE_ROOT ?? tmpdir(), 'database-')));
        service = new DatabaseService({ machineHome: new MachineHome(join(root, 'home')) });
        const connection = { engine: 'mysql', host: url.hostname, port: Number(url.port || 3306), ...account };
        ({ session } = await ok<{ session: string }>(call(service, 'client-1', 'open', { connection })));
    });

    afterAll(async () => {
        await call(service, 'client-1', 'execute', { session, sql: `DROP TABLE IF EXISTS \`${database}\`.\`${table}\`` });
        await service.dispose();
        await rm(root, { recursive: true, force: true });
    });

    test('an agent finds the last orders over 1000 with the password a client handed over, and writes only where allowed', async () => {
        const home = join(root, 'agent-home');
        const config = { engine: 'mysql' as const, host: url.hostname, port: Number(url.port || 3306), user: account.user, database };
        const place: DatabasePlace = { projectId: 'p1', folder: root };
        const { agents } = await agentDatabases(service, home, [{ id: 'db', name: 'Test database', shared: true, config }]);

        if (account.password !== '') {
            expect(await refusedWith(agents.tables(place, 'chat-1', 'db', null))).toBe('database-locked');
            await agents.handPasswords('p1', 'client-1', { db: account.password });
        }
        const listed = await agents.tables(place, 'chat-1', 'db', null);
        expect(listed.tables.map((table) => table.name)).toContain('orders');

        const sql = 'SELECT id, total, placed_at FROM orders WHERE total > 1000 ORDER BY placed_at DESC';
        const query = await agents.query(place, 'chat-1', 'db', sql, { schema: null, limit: 10 });
        const direct = await ok<{ results: { rows: Cell[][] }[] }>(call(service, 'client-1', 'execute', { session, sql: `${sql} LIMIT 10` }));
        expect(query.result.rows).toEqual(direct.results[0]!.rows);
        expect(query.result.rows).toHaveLength(10);
        // The statement's own ORDER BY holds: these are the newest orders, newest first, and no LIMIT was added to get them.
        const placed = query.result.rows.map((row) => String(row[2]));
        expect(placed).toEqual([...placed].sort().reverse());
        expect(query.result.hasMore).toBe(true);
        expect(query.result.rows.every((row) => Number(row[1]) > 1000)).toBe(true);

        expect(await refusedWith(agents.query(place, 'chat-1', 'db', `DROP TABLE \`${table}\``, { schema: null, limit: 10 }))).toBe('unsupported');
        const own = `${table}_agent`;
        expect(await refusedWith(agents.execute(place, 'chat-1', 'db', `CREATE TABLE \`${own}\` (id INT PRIMARY KEY)`, null))).toBe('database-write-off');

        await agents.setAccess('p1', 'db', 'write', 'client-1', true);
        try {
            const executed = await agents.execute(
                place,
                'chat-1',
                'db',
                `CREATE TABLE \`${own}\` (id INT PRIMARY KEY); INSERT INTO \`${own}\` VALUES (1), (2); SELECT COUNT(*) AS n FROM \`${own}\``,
                null
            );
            expect(executed.results.map((result) => result.kind)).toEqual(['done', 'done', 'rows']);
            expect(executed.results[1]).toMatchObject({ affected: 2 });
        } finally {
            await agents.execute(place, 'chat-1', 'db', `DROP TABLE IF EXISTS \`${own}\``, null);
        }
    });

    test('finds the container that serves the server and reaches it through a Docker tunnel', async () => {
        const { containers } = await ok<{ containers: { name: string; ports: { container: number; host: number | null }[] }[] }>(
            call(service, 'client-1', 'discover', { kind: 'docker' })
        );
        const port = Number(url.port || 3306);
        const served = containers.find((container) => container.ports.some((entry) => entry.host === port));
        expect(served).toBeDefined();

        const tunnel = { engine: 'mysql', host: '', ...account, tunnel: { kind: 'docker', container: served!.name } };
        const { session: tunneled } = await ok<{ session: string }>(call(service, 'client-2', 'open', { connection: tunnel }));
        const { tables } = await ok<{ tables: { name: string }[] }>(call(service, 'client-2', 'tables', { session: tunneled, schema: database }));
        expect(tables.length).toBeGreaterThan(0);
        await ok(call(service, 'client-2', 'close', { session: tunneled }));
    }, 30_000);
});
