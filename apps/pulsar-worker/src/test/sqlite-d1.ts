import { Database } from 'bun:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/* A database with every migration applied. One in a file gets only those that came since it was last opened. */
export function migratedDatabase(path = ':memory:'): Database {
    const database = new Database(path);
    database.exec('PRAGMA foreign_keys = ON');
    const migrations = join(import.meta.dir, '../../migrations');
    const files = readdirSync(migrations).sort();
    const { user_version: applied } = database.query('PRAGMA user_version').get() as { user_version: number };
    for (const file of files.slice(applied)) {
        database.exec(readFileSync(join(migrations, file), 'utf8'));
    }
    database.exec(`PRAGMA user_version = ${files.length}`);
    return database;
}

interface ShimStatement {
    batched(): { results: unknown[]; meta: { changes: number }; success: true };
}

// The Worker's real SQL runs on SQLite; only the D1 transport is adapted.
export function d1(database: Database): D1Database {
    return {
        prepare(sql: string) {
            const query = (values: unknown[] = []) => ({
                bind(...bound: unknown[]) {
                    return query(bound);
                },
                async first() {
                    return database.query(sql).get(...(values as never[])) ?? null;
                },
                async run() {
                    const result = database.query(sql).run(...(values as never[]));
                    return { meta: { changes: result.changes }, success: true };
                },
                async all() {
                    return { results: database.query(sql).all(...(values as never[])), success: true };
                },
                batched() {
                    const results = database.query(sql).all(...(values as never[]));
                    const { changes } = database.query('SELECT changes() AS changes').get() as { changes: number };
                    return { results, meta: { changes }, success: true as const };
                }
            });
            return query();
        },
        // One transaction, as D1 runs a batch.
        async batch(statements: ShimStatement[]) {
            return database.transaction(() => statements.map((statement) => statement.batched()))();
        }
    } as unknown as D1Database;
}
