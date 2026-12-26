import { expect, test } from 'bun:test';
import type { FileHandle } from 'node:fs/promises';
import { writeWhole } from './write-whole.ts';

test('goes on until every byte is written when the disk takes only a part at a time', async () => {
    const written: number[] = [];
    const handle = {
        write: async (bytes: Uint8Array, offset: number, length: number) => {
            const taken = bytes.subarray(offset, offset + Math.min(length, 4));
            written.push(...taken);

            return { bytesWritten: taken.byteLength, buffer: bytes };
        }
    } as unknown as Pick<FileHandle, 'write'>;

    await writeWhole(handle, new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]));

    expect(written).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
});
