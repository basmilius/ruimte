import { beforeEach, describe, expect, test } from 'bun:test';
import type { DatabaseResponse, StatementResult } from '@adecore/database/protocol';
import { WriteTracker } from './database-writes.ts';

const MYSQL = { engine: 'mysql', host: '127.0.0.1', user: 'root', database: 'shop' } as const;

let tracker: WriteTracker;

function ok(result: unknown): DatabaseResponse {
    return { id: 'r', ok: true, result } as DatabaseResponse;
}

function observe(method: string, params: Record<string, unknown>, result: unknown) {
    return tracker.observe({ id: 'r', method, params: { session: 's1', ...params } }, ok(result), 'client-1').map(({ config: _config, ...write }) => write);
}

function done(sql: string, affected = 1): StatementResult {
    return { kind: 'done', sql, affected, lastInsertId: null, elapsedMs: 1 };
}

function rows(sql: string): StatementResult {
    return { kind: 'rows', sql, columns: [], rows: [[1]], hasMore: false, elapsedMs: 1 };
}

function execute(results: StatementResult[], inTransaction = false, schema?: string) {
    return observe('execute', { sql: '', ...(schema === undefined ? {} : { schema }) }, { results, inTransaction });
}

beforeEach(() => {
    tracker = new WriteTracker();
    tracker.observe({ id: 'r', method: 'open', params: { connection: MYSQL } }, ok({ session: 's1' }), 'client-1');
});

describe('what a statement wrote', () => {
    test.each([
        ['insert into orders (id) values (1)', { schema: 'shop', table: 'orders' }],
        ['-- seed\nINSERT IGNORE INTO `crm`.`Weird``Name` VALUES (1)', { schema: 'crm', table: 'Weird`Name' }],
        ['insert or replace into "orders" values (1)', { schema: 'shop', table: 'orders' }],
        ['UPDATE orders o SET total = 1', { schema: 'shop', table: 'orders' }],
        ['delete from orders where id = 1;', { schema: 'shop', table: 'orders' }],
        // More than one table, or one the SQL does not name.
        ['UPDATE orders JOIN customers ON true SET total = 1', {}],
        ['DELETE FROM orders USING orders JOIN customers', {}],
        ['WITH old AS (SELECT 1) DELETE FROM orders WHERE id IN (SELECT * FROM old)', {}]
    ])('%s', (sql, target) => {
        expect(execute([done(sql)])).toEqual([{ structure: false, statement: true, ...target }]);
    });

    test.each([
        ['ALTER TABLE orders ADD note TEXT', { schema: 'shop', table: 'orders' }],
        ['create table if not exists crm.leads (id int)', { schema: 'crm', table: 'leads' }],
        ['TRUNCATE orders', { schema: 'shop', table: 'orders' }],
        ['DROP TABLE IF EXISTS orders, customers', {}],
        ['DROP DATABASE shop', {}]
    ])('%s', (sql, target) => {
        expect(execute([done(sql, 0)])).toEqual([{ structure: true, statement: true, ...target }]);
    });

    test('nothing for a read, a statement that failed or one that found no row', () => {
        expect(
            execute([
                rows('SELECT * FROM orders'),
                rows('WITH x AS (SELECT 1) SELECT * FROM x'),
                rows('EXPLAIN DELETE FROM orders'),
                done('SET @a = 1'),
                done('CREATE TEMPORARY TABLE picked (id int)', 0),
                done('DELETE FROM orders WHERE id = 9', 0),
                { kind: 'error', sql: 'INSERT INTO orders VALUES (1)', error: { code: 'query-failed', message: 'no' }, elapsedMs: 1 }
            ])
        ).toEqual([]);
        expect(execute([rows('INSERT INTO orders VALUES (1) RETURNING id')])).toHaveLength(1);
    });

    test('a table is in the schema the session moved to', () => {
        execute([done('USE crm', 0)]);
        expect(execute([done('DELETE FROM leads')])).toMatchObject([{ schema: 'crm', table: 'leads' }]);
        expect(execute([done('DELETE FROM leads')], false, 'archive')).toMatchObject([{ schema: 'archive', table: 'leads' }]);
    });

    test('one change per table, and one for the structure of several', () => {
        expect(
            execute([
                done('INSERT INTO orders VALUES (1)'),
                done('INSERT INTO orders VALUES (2)'),
                done('CREATE TABLE a (id int)', 0),
                done('CREATE TABLE b (id int)', 0)
            ])
        ).toEqual([
            { structure: true, statement: true, schema: 'shop' },
            { structure: false, statement: true, schema: 'shop', table: 'orders' }
        ]);
    });

    test('submitted edits and an import name their table', () => {
        const target = { schema: 'shop', table: 'orders' };
        expect(observe('apply', { ...target, changes: [] }, { affected: 1 })).toEqual([{ structure: false, statement: false, ...target }]);
        expect(observe('import', { ...target, path: '/a.csv' }, { rows: 1 })).toEqual([{ structure: false, statement: false, ...target }]);
        expect(observe('rows', target, {})).toEqual([]);
    });
});

describe('a transaction', () => {
    test('counts once it is committed', () => {
        expect(execute([done('BEGIN', 0), done('DELETE FROM orders')], true)).toEqual([]);
        expect(execute([done('COMMIT', 0)])).toMatchObject([{ table: 'orders' }]);

        observe('transaction', { action: 'begin' }, { active: true });
        expect(observe('apply', { schema: 'shop', table: 'orders', changes: [] }, { affected: 1 })).toEqual([]);
        expect(observe('transaction', { action: 'commit' }, { active: false })).toHaveLength(1);
    });

    test('that is rolled back or lost wrote nothing', () => {
        execute([done('BEGIN', 0), done('DELETE FROM orders')], true);
        expect(execute([done('ROLLBACK', 0)])).toEqual([]);

        execute([done('BEGIN', 0), done('DELETE FROM orders')], true);
        expect(observe('transaction', { action: 'rollback' }, { active: false })).toEqual([]);

        execute([done('BEGIN', 0), done('DELETE FROM orders')], true);
        const deadlock = { id: 'r', ok: false, error: { code: 'query-failed', message: 'Deadlock', inTransaction: false } } as const;
        tracker.observe({ id: 'r', method: 'apply', params: { session: 's1' } }, deadlock, 'client-1');
        expect(execute([done('SELECT 1', 0)])).toEqual([]);
    });

    test('ends with its session', () => {
        execute([done('BEGIN', 0), done('DELETE FROM orders')], true);
        tracker.release('client-1');
        expect(execute([done('COMMIT', 0)])).toEqual([]);
    });
});
