import { describe, expect, test } from 'bun:test';
import { strFromU8, strToU8, unzipSync } from 'fflate';
import { streamZip, type ZipSource } from '@/output/zip-stream';

function source(name: string, mime: string, pieces: readonly string[]): ZipSource {
    return {
        name,
        mime,
        read: async (accept) => {
            for (const piece of pieces) {
                await accept(strToU8(piece) as Uint8Array<ArrayBuffer>);
            }
        }
    };
}

async function zipped(sources: readonly ZipSource[], modifiedAt = Date.UTC(2026, 9, 25)): Promise<Record<string, string>> {
    const written: Uint8Array<ArrayBuffer>[] = [];
    await streamZip(sources, modifiedAt, async (bytes) => void written.push(bytes));
    const files = unzipSync(new Uint8Array(await new Blob(written).arrayBuffer()));

    return Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, strFromU8(bytes)]));
}

describe('streamZip', () => {
    test('holds every file under its path, whole, also one that came in pieces and an empty one', async () => {
        const files = await zipped([
            source('docs/één.md', 'text/markdown', ['# One', '\n\ntwo\n']),
            source('app.bin', 'application/octet-stream', ['bin', 'ary']),
            source('empty.txt', 'text/plain', [''])
        ]);

        expect(files).toEqual({ 'docs/één.md': '# One\n\ntwo\n', 'app.bin': 'binary', 'empty.txt': '' });
    });

    test('takes a date a zip cannot say', async () => {
        expect(await zipped([source('a.txt', 'text/plain', ['a'])], 0)).toEqual({ 'a.txt': 'a' });
    });

    test('a write that fails stops the read', async () => {
        let reads = 0;
        const endless: ZipSource = {
            name: 'a.bin',
            mime: 'application/octet-stream',
            read: async (accept) => {
                for (; reads < 100; reads++) {
                    await accept(new Uint8Array(1024));
                }
            }
        };

        await expect(
            streamZip([endless], 0, async () => {
                throw new Error('disk full');
            })
        ).rejects.toThrow('disk full');
        expect(reads).toBe(0);
    });
});
