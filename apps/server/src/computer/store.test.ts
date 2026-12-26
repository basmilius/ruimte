import { describe, expect, onTestFinished, spyOn, test } from 'bun:test';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempHome } from './computer-test-helpers.ts';
import { ComputerUseStore } from './store.ts';

async function grantsFile(home: string): Promise<unknown> {
    return JSON.parse(await readFile(join(home, 'computer-use', 'grants.json'), 'utf8'));
}

describe('grants given at the same moment', () => {
    test('are all in the file, whatever order the disk would finish them in', async () => {
        const home = await tempHome();
        const store = new ComputerUseStore(home, () => 5);
        const ids = Array.from({ length: 20 }, (_, i) => `com.example.shells-${i}`);
        await Promise.all(ids.map((id) => store.rememberTerminal(id, 'Shells')));

        expect(await grantsFile(home)).toEqual({ always: [], terminals: ids.map((bundleId) => ({ bundleId, name: 'Shells', at: 5 })) });
    });
});

describe('a damaged file', () => {
    test('is set aside before a new grant is written, and starts with nothing granted', async () => {
        const home = await tempHome();
        const folder = join(home, 'computer-use');
        const damaged = '{"always":[],"terminals":[{"bundleId":"com.example.shells"';
        await mkdir(folder, { recursive: true });
        await writeFile(join(folder, 'grants.json'), damaged);
        const warn = spyOn(console, 'warn').mockImplementation(() => undefined);
        onTestFinished(() => warn.mockRestore());

        const store = new ComputerUseStore(home, () => 5);
        await store.load();
        await store.allowAlways('com.example.notes', 'Notes');

        const kept = (await readdir(folder)).filter((name) => name.startsWith('grants.json.corrupt-'));
        expect(kept).toHaveLength(1);
        expect(await readFile(join(folder, kept[0]!), 'utf8')).toBe(damaged);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(store.lasting()).toEqual({ always: [{ bundleId: 'com.example.notes', name: 'Notes', at: 5 }], terminals: [] });
    });
});

describe('taking a grant back', () => {
    test('"always" goes from the file, and only for that app', async () => {
        const home = await tempHome();
        let now = 10;
        const store = new ComputerUseStore(home, () => now);
        await store.allowAlways('com.example.textedit', 'TextEdit');
        now = 20;
        await store.allowAlways('com.example.notes', 'Notes');

        expect(await store.revokeAlways('com.example.textedit')).toBe(true);
        expect(store.alwaysAllowed('com.example.textedit')).toBe(false);
        expect(store.lasting().always).toEqual([{ bundleId: 'com.example.notes', name: 'Notes', at: 20 }]);
        expect(await grantsFile(home)).toEqual({ always: [{ bundleId: 'com.example.notes', name: 'Notes', at: 20 }], terminals: [] });
        expect(await store.revokeAlways('com.example.textedit')).toBe(false);
    });

    test('a terminal is forgotten, and a restart reads it that way', async () => {
        const home = await tempHome();
        const store = new ComputerUseStore(home, () => 5);
        await store.rememberTerminal('com.example.shells', 'Shells');
        await store.allowAlways('com.example.shells', 'Shells');

        expect(await store.forgetTerminal('com.example.shells')).toBe(true);
        expect(store.knownTerminal('com.example.shells')).toBe(false);
        expect(await store.forgetTerminal('com.example.shells')).toBe(false);

        const restarted = new ComputerUseStore(home);
        await restarted.load();
        expect(restarted.lasting()).toEqual({ always: [{ bundleId: 'com.example.shells', name: 'Shells', at: 5 }], terminals: [] });
    });
});
