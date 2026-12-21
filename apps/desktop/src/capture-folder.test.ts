import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CaptureFolderStore } from './capture-folder';

let home: string;
let file: string;

function store(): CaptureFolderStore {
    return new CaptureFolderStore(file, () => join(home, 'Downloads'));
}

beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'ruimte-capture-folder-'));
    file = join(home, 'data', 'capture-folder.json');
});

afterEach(async () => {
    await rm(home, { recursive: true, force: true });
});

test('is Downloads until a person chooses a folder, which outlives a restart until it is reset', async () => {
    const clips = join(home, 'Clips');
    await mkdir(clips);

    expect(store().current()).toEqual({ path: join(home, 'Downloads'), chosen: false });
    expect(store().choose(clips)).toEqual({ path: clips, chosen: true });
    expect(store().current()).toEqual({ path: clips, chosen: true });
    expect(store().choose(null)).toEqual({ path: join(home, 'Downloads'), chosen: false });
});

test('falls back to Downloads while the chosen folder is gone, and comes back with it', async () => {
    const clips = join(home, 'Clips');
    await mkdir(clips);
    store().choose(clips);
    await rm(clips, { recursive: true });

    expect(store().current().chosen).toBe(false);

    await mkdir(clips);

    expect(store().current().path).toBe(clips);
});

test('reads a broken or odd file as no choice', async () => {
    await mkdir(join(home, 'data'));

    for (const text of ['{', 'null', '{"path":3}', '{"path":"relative"}']) {
        await writeFile(file, text);

        expect(store().current().chosen).toBe(false);
    }
});
