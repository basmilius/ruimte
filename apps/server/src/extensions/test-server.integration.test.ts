import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTestServer, removeTestFolders } from './test-server.ts';

const root = mkdtempSync(join(process.env.RUIMTE_INTEGRATION_FIXTURE_ROOT ?? tmpdir(), 'ruimte-test-server-'));

mkdirSync(join(root, 'server'));
writeFileSync(join(root, 'server', 'counter.ts'), 'let count = 0;\n\nexport function next(): number {\n    count += 1;\n\n    return count;\n}\n');
writeFileSync(
    join(root, 'server', 'index.ts'),
    `import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineServer, machine, storage } from '@ruimte/extension/server';
import { next } from './counter';

export default defineServer({
    async next() {
        return next();
    },
    async note(text: string) {
        const file = join(machine.dataFolder, 'note.txt');
        const before = existsSync(file) ? readFileSync(file, 'utf8') : null;

        writeFileSync(file, text);

        return before;
    },
    async keep(value: string) {
        await storage.machine.set('kept', value);
    }
});
`
);

afterAll(() => {
    rmSync(root, { recursive: true, force: true });
    removeTestFolders();
});

function serverOf() {
    return createTestServer<{
        next(): Promise<number>;
        note(text: string): Promise<string | null>;
        keep(value: string): Promise<void>;
    }>({
        entry: join(root, 'server', 'index.ts'),
        manifest: { id: 'acme.probe' }
    });
}

describe('createTestServer', () => {
    test('loads every file of the project afresh, so a module of one test server keeps nothing of another', async () => {
        const first = await serverOf();

        expect(await first.call('next')).toEqual({ ok: true, value: 1 });
        expect(await first.call('next')).toEqual({ ok: true, value: 2 });
        expect(await (await serverOf()).call('next')).toEqual({ ok: true, value: 1 });
    });

    test('lets what a server loaded speak for that server, while a later one runs', async () => {
        const first = await serverOf();
        const second = await serverOf();

        await first.call('keep', 'first');
        await second.call('keep', 'second');

        expect(first.storage).toEqual({ kept: 'first' });
        expect(second.storage).toEqual({ kept: 'second' });
    });

    test('gives each test server a data folder of its own that exists', async () => {
        const first = await serverOf();
        const second = await serverOf();

        expect(await first.call('note', 'first')).toEqual({ ok: true, value: null });
        expect(await second.call('note', 'second')).toEqual({ ok: true, value: null });
        expect(await first.call('note', 'again')).toEqual({ ok: true, value: 'first' });
    });
});
