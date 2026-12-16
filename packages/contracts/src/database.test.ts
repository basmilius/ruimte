import { describe, expect, test } from 'bun:test';
import { readDatabaseEntries } from './database.ts';

describe('database connections on the wire', () => {
    test('an entry this release cannot read is kept as it stands', () => {
        const postgres = { id: 'pg', name: 'Analytics', config: { engine: 'postgres', host: 'db' } };
        const sqlite = { id: 'local', name: 'Local', config: { engine: 'sqlite', path: 'data/app.sqlite' } } as const;
        expect(readDatabaseEntries([sqlite, postgres, 'nonsense'])).toEqual([{ connection: sqlite }, { raw: postgres }, { raw: 'nonsense' }]);
    });
});
