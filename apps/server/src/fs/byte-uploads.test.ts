import { expect, spyOn, test } from 'bun:test';
import { mkdir, open, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempHomes } from '../temp-home-test-helpers.ts';
import { planByteWrite, publishBytes } from './byte-uploads.ts';
import { codeOf, projectBoundary } from './test-boundary.ts';
import * as write from './write.ts';

const newHome = tempHomes('ruimte-fs-bytes-');

test('a byte upload that replaces a file waits for a text save halfway into it, and loses to it', async () => {
    const root = await newHome();
    const project = join(root, 'project');
    const path = join(project, 'notes.txt');

    await mkdir(project);
    await writeFile(path, 'one\n');

    const boundary = projectBoundary(root, project);
    const planned = await planByteWrite({ path, within: project, size: 5, replace: true }, boundary);
    const inTurnOfFile = write.inTurnOfFile;
    const asked = Promise.withResolvers<void>();
    // A save that opened the file and writes it in place once the upload is at the point where it swaps the file.
    const handle = await open(path, 'r+');
    const saving = inTurnOfFile(await stat(path), async () => {
        await asked.promise;
        await handle.write('saved\n', 0);
        await handle.close();
    });
    const turns = spyOn(write, 'inTurnOfFile').mockImplementation((file, work) => {
        asked.resolve();

        return inTurnOfFile(file, work);
    });

    try {
        const publishing = publishBytes(planned, Uint8Array.from([1, 2, 3, 4, 5]), boundary);

        // Without a turn the upload swaps the file and the save goes into the one it unlinked.
        void publishing.then(
            () => asked.resolve(),
            () => asked.resolve()
        );

        expect(await codeOf(publishing)).toBe('conflict');
        await saving;
        expect(await readFile(path, 'utf8')).toBe('saved\n');
    } finally {
        turns.mockRestore();
    }
});
