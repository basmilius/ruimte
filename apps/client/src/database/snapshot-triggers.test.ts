import { describe, expect, test } from 'bun:test';
import type { DatabaseConnection } from '@ruimte/contracts';
import { TransportError } from '@/transport-api/transport';
import { snapshotTrigger, UNCHANGED_LIST_MS } from './snapshot-triggers.ts';

const SHOP: DatabaseConnection = { id: 'shop', name: 'Shop', shared: true, config: { engine: 'mysql', host: 'db', user: 'app' } };
const OTHER: DatabaseConnection = { id: 'other', name: 'Other', shared: true, config: { engine: 'mysql', host: 'elsewhere', user: 'app' } };

const LOG = { name: 'log', kind: 'table' };
const USERS = { name: 'users', kind: 'table' };

/* A connection whose tables are listed as every table tab does; `failures` are how the first snapshots end. */
function listing(failures: Error[] = []) {
    const time = { now: 0 };
    const asked: string[] = [];
    const observe = snapshotTrigger(
        () => [SHOP],
        async (connectionId) => {
            asked.push(connectionId);
            const failure = failures.shift();
            if (failure !== undefined) {
                throw failure;
            }
        },
        () => time.now
    );
    return {
        time,
        asked,
        open: (session: string): void =>
            observe({ request: { method: 'open', params: { connection: SHOP.config } }, response: { ok: true, result: { session } } }),
        list: async (session: string, schema: string, tables: Record<string, unknown>[]): Promise<void> => {
            observe({ request: { method: 'tables', params: { session, schema } }, response: { ok: true, result: { tables } } });
            await new Promise((resolve) => setImmediate(resolve));
        }
    };
}

describe('when the machine takes a snapshot again', () => {
    test('a tree that reads the schemas of a session has its connection taken again, once at a time', async () => {
        const asked: string[] = [];
        let finish = (): void => undefined;
        const observe = snapshotTrigger(
            () => [SHOP, OTHER],
            (connectionId) => {
                asked.push(connectionId);
                return new Promise<void>((resolve) => {
                    finish = resolve;
                });
            }
        );
        observe({
            request: { method: 'open', params: { connection: { ...SHOP.config, password: 'hunter2' } } },
            response: { ok: true, result: { session: 's1', server: { flavor: 'mariadb', version: '11' } } }
        });
        observe({ request: { method: 'schemas', params: { session: 's1' } }, response: { ok: true, result: { schemas: [] } } });
        observe({ request: { method: 'schemas', params: { session: 's1' } }, response: { ok: true, result: { schemas: [] } } });
        expect(asked).toEqual(['shop']);
        finish();
        await new Promise((resolve) => setImmediate(resolve));
        observe({ request: { method: 'schemas', params: { session: 's1' } }, response: { ok: true, result: { schemas: [] } } });
        expect(asked).toEqual(['shop', 'shop']);
    });

    test('reading the live tables refreshes an old snapshot even when the schema list stays cached', async () => {
        const asked: string[] = [];
        const observe = snapshotTrigger(
            () => [SHOP],
            async (connectionId) => {
                asked.push(connectionId);
            }
        );
        observe({ request: { method: 'open', params: { connection: SHOP.config } }, response: { ok: true, result: { session: 's1' } } });
        observe({
            request: { method: 'tables', params: { session: 's1', schema: 'shop' } },
            response: { ok: true, result: { tables: [{ name: 'log', kind: 'table', rowEstimate: 500, comment: null }] } }
        });
        await new Promise((resolve) => setImmediate(resolve));
        expect(asked).toEqual(['shop']);
    });

    test('tables received during an older snapshot ask once more after it finishes', async () => {
        const asked: string[] = [];
        const waiting: Array<() => void> = [];
        const observe = snapshotTrigger(
            () => [SHOP],
            (connectionId) => {
                asked.push(connectionId);
                return new Promise<void>((resolve) => waiting.push(resolve));
            }
        );
        observe({ request: { method: 'open', params: { connection: SHOP.config } }, response: { ok: true, result: { session: 's1' } } });
        observe({ request: { method: 'schemas', params: { session: 's1' } }, response: { ok: true, result: { schemas: [] } } });
        const tables = {
            request: { method: 'tables', params: { session: 's1', schema: 'shop' } },
            response: { ok: true, result: { tables: [{ name: 'log' }] } }
        };
        observe(tables);
        observe(tables);
        expect(asked).toEqual(['shop']);
        waiting.shift()!();
        await new Promise((resolve) => setImmediate(resolve));
        expect(asked).toEqual(['shop', 'shop']);
        waiting.shift()!();
        await new Promise((resolve) => setImmediate(resolve));
        expect(asked).toEqual(['shop', 'shop']);
    });

    test('five equal table lists ask once, and a new table, another kind and another schema each ask again', async () => {
        const { asked, open, list } = listing();
        open('s1');
        for (let tab = 0; tab < 5; tab++) {
            await list('s1', 'shop', [{ ...LOG, rowEstimate: 500 + tab }]);
        }
        expect(asked).toHaveLength(1);
        await list('s1', 'shop', [LOG, USERS]);
        expect(asked).toHaveLength(2);
        await list('s1', 'shop', [LOG, { ...USERS, kind: 'view' }]);
        expect(asked).toHaveLength(3);
        await list('s1', 'stats', [LOG]);
        expect(asked).toHaveLength(4);
    });

    test('a new session asks for equal tables again, since its connection may point elsewhere now', async () => {
        const { asked, open, list } = listing();
        open('s1');
        await list('s1', 'shop', [LOG]);
        open('s2');
        await list('s2', 'shop', [LOG]);
        expect(asked).toHaveLength(2);
    });

    test('an equal list asks again once the last snapshot is old', async () => {
        const { time, asked, open, list } = listing();
        open('s1');
        await list('s1', 'shop', [LOG]);
        time.now = UNCHANGED_LIST_MS - 1;
        await list('s1', 'shop', [LOG]);
        expect(asked).toHaveLength(1);
        time.now = UNCHANGED_LIST_MS;
        await list('s1', 'shop', [LOG]);
        await list('s1', 'shop', [LOG]);
        expect(asked).toHaveLength(2);
    });

    test.each([
        ['a snapshot that failed is asked for again by the next equal list', 'snapshot-failed', 2],
        ['a slow snapshot the machine goes on reading is not', 'snapshot-slow', 1]
    ])('%s', async (_name, code, times) => {
        const { asked, open, list } = listing([new TransportError(code, 'No snapshot')]);
        open('s1');
        await list('s1', 'shop', [LOG]);
        await list('s1', 'shop', [LOG]);
        await list('s1', 'shop', [LOG]);
        expect(asked).toHaveLength(times);
    });

    test('a session it did not see open, a closed one and a failed answer ask for nothing', () => {
        const asked: string[] = [];
        const observe = snapshotTrigger(
            () => [SHOP],
            async (connectionId) => {
                asked.push(connectionId);
            }
        );
        observe({ request: { method: 'schemas', params: { session: 'unknown' } }, response: { ok: true, result: { schemas: [] } } });
        observe({ request: { method: 'open', params: { connection: SHOP.config } }, response: { ok: false } });
        observe({ request: { method: 'open', params: { connection: SHOP.config } }, response: { ok: true, result: { session: 's2' } } });
        observe({ request: { method: 'close', params: { session: 's2' } }, response: { ok: true, result: null } });
        observe({ request: { method: 'schemas', params: { session: 's2' } }, response: { ok: true, result: { schemas: [] } } });
        expect(asked).toEqual([]);
    });
});
