import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IPC_EVENT, IPC_INVOKE, IPC_SEND } from '@ruimte/desktop-bridge/ipc';

const SOURCE = join(import.meta.dir, '..');
const PRELOAD = readFileSync(join(SOURCE, 'preload.ts'), 'utf8');
const TABLE = readFileSync(join(SOURCE, '../../../packages/desktop-bridge/src/ipc.ts'), 'utf8');

function channels(text: string, pattern: RegExp): string[] {
    return [...text.matchAll(pattern)].map((match) => match[1] as string);
}

function mainSources(): string[] {
    return readdirSync(SOURCE, { recursive: true, encoding: 'utf8' })
        .filter((path) => path.endsWith('.ts') && !path.endsWith('.test.ts'))
        .filter((path) => path !== 'preload.ts' && path !== 'guest.ts')
        .map((path) => readFileSync(join(SOURCE, path), 'utf8'));
}

function sorted(names: Iterable<string>): string[] {
    return [...new Set(names)].sort();
}

const MAIN = mainSources();

describe('the channel table of @ruimte/desktop-bridge/ipc', () => {
    test('has a handler in the main process for every invoke channel and none for another', () => {
        const registered = MAIN.flatMap((text) => channels(text, /\b(?:ipc|ipcMain)\.handle\(\s*'([^']+)'/g));

        expect(Object.keys(IPC_INVOKE).length).toBeGreaterThan(50);
        expect(sorted(registered)).toEqual(sorted(Object.keys(IPC_INVOKE)));
    });

    test('has a listener in the main process for every send channel and none for another', () => {
        const registered = MAIN.flatMap((text) => channels(text, /\b(?:ipc|ipcMain)\.(?:on|once)\(\s*'([^']+)'/g));

        expect(sorted(registered)).toEqual(sorted(Object.keys(IPC_SEND)));
    });

    test('is what the preload calls, by kind', () => {
        expect(sorted(channels(PRELOAD, /\binvoke\(\s*'([^']+)'/g))).toEqual(sorted(Object.keys(IPC_INVOKE)));
        expect(sorted(channels(PRELOAD, /\bsend\(\s*'([^']+)'/g))).toEqual(sorted(Object.keys(IPC_SEND)));
        expect(sorted(channels(PRELOAD, /\bon\(\s*'([^']+)'/g))).toEqual(sorted(Object.keys(IPC_EVENT)));
    });

    test('shows a saved file and a capture through the one channel that checks who wrote it', () => {
        expect(PRELOAD.match(/reveal: \(path\) => invoke\('save-stream:reveal', path\)/g)).toHaveLength(2);
        expect(MAIN.join('\n').match(/shell\.showItemInFolder\(/g)).toHaveLength(2);
        expect(MAIN.join('\n')).toContain('written.reveal(event.sender, path, (own) => shell.showItemInFolder(own))');
    });

    test('names every event channel in the main process, which sends it', () => {
        const text = MAIN.join('\n');
        const sentByTheShell = ['menu:run'];

        expect(Object.keys(IPC_EVENT).filter((channel) => !sentByTheShell.includes(channel) && !text.includes(`'${channel}'`))).toEqual([]);
    });

    test('keeps a channel name in one kind per direction', () => {
        expect(Object.keys(IPC_INVOKE).filter((channel) => channel in IPC_SEND)).toEqual([]);
    });

    test('entry.ts installs no channel itself, only through the modules in src/main', () => {
        expect(channels(readFileSync(join(SOURCE, 'entry.ts'), 'utf8'), /\b(?:ipc|ipcMain)\.(?:handle|on|once)\(\s*'([^']+)'/g)).toEqual([]);
    });
});

describe('what the preload bundles', () => {
    test('is the table with its types and nothing of the main process', () => {
        const imports = (text: string) =>
            [...text.matchAll(/^import (type )?[^;]*? from '([^']+)'/gm)].map((match) => ({ type: match[1] !== undefined, from: match[2] }));

        expect(imports(TABLE).filter((entry) => !entry.type)).toEqual([]);
        expect(
            imports(PRELOAD)
                .filter((entry) => !entry.type)
                .map((entry) => entry.from)
        ).toEqual(['@adecore/shell/bridge', '@ruimte/desktop-bridge/browser-control', 'electron', './machine-argument']);
    });
});

describe('the floating controls of a recording', () => {
    const CONTROLS_PRELOAD = readFileSync(join(SOURCE, 'capture-controls-preload.ts'), 'utf8');
    const CONTROLS_MAIN = readFileSync(join(SOURCE, 'main/capture-controls.ts'), 'utf8');

    test('bundle only their page helpers and reach no channel of the app', () => {
        const runtime = [...CONTROLS_PRELOAD.matchAll(/^import (type )?[^;]*? from '([^']+)'/gm)]
            .filter((match) => match[1] === undefined)
            .map((match) => match[2]);

        const tables = [...Object.keys(IPC_INVOKE), ...Object.keys(IPC_SEND), ...Object.keys(IPC_EVENT)];

        expect(runtime).toEqual(['electron', './capture-controls-page']);
        expect(tables.filter((channel) => CONTROLS_PRELOAD.includes(`'${channel}'`))).toEqual([]);
        expect(CONTROLS_PRELOAD).not.toContain('contextBridge');
    });

    test('listen on their own window only, never on the app-wide ipc', () => {
        expect(CONTROLS_MAIN).toContain('contents.ipc.on(CONTROLS_STOP_CHANNEL');
        expect(CONTROLS_MAIN).not.toMatch(/\bipcMain\b/);
    });
});
