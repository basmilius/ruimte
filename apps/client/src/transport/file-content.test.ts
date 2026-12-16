import { expect, test } from 'bun:test';
import type { RequestMap } from '@ruimte/contracts';
import { TransportError } from '../transport-api/transport';
import { readFile } from './file-content';

type ReadResult = RequestMap['fs.read']['result'];

interface OpenRead {
    path: string;
    resolve(result: ReadResult): void;
    reject(error: unknown): void;
}

function openTransport() {
    const reads: OpenRead[] = [];
    const transport = {
        request: (_type: 'fs.read', payload: RequestMap['fs.read']['payload']) =>
            new Promise<ReadResult>((resolve, reject) => {
                reads.push({ path: payload.path, resolve, reject });
            })
    } as Parameters<typeof readFile>[0];

    return { transport, reads };
}

const TEXT: ReadResult = { kind: 'text', text: 'body', encoding: 'utf-8', size: 4, mtime: 1 };

async function settled(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
}

test('a machine gets four reads at once and the next leaves when one answers or fails', async () => {
    const { transport, reads } = openTransport();
    const answers = Array.from({ length: 10 }, (_, index) => readFile(transport, { path: `/file-${index}` }));

    expect(reads.map((read) => read.path)).toEqual(['/file-0', '/file-1', '/file-2', '/file-3']);

    reads[0]!.resolve(TEXT);
    await settled();

    expect(await answers[0]).toEqual(TEXT);
    expect(reads.map((read) => read.path).at(-1)).toBe('/file-4');
    expect(reads).toHaveLength(5);

    reads[1]!.reject(new TransportError('disconnected', 'The connection closed'));
    await settled();

    await expect(answers[1]).rejects.toThrow('The connection closed');
    expect(reads).toHaveLength(6);
    expect(reads.at(-1)!.path).toBe('/file-5');
});

test('a read let go while it waits never goes out', async () => {
    const { transport, reads } = openTransport();
    const released = new AbortController();
    const running = Array.from({ length: 4 }, (_, index) => readFile(transport, { path: `/file-${index}` }));
    const dropped = readFile(transport, { path: '/dropped' }, released.signal);
    const next = readFile(transport, { path: '/next' });

    released.abort();
    reads[0]!.resolve(TEXT);
    await settled();

    await expect(dropped).rejects.toThrow();
    expect(reads.map((read) => read.path)).toEqual(['/file-0', '/file-1', '/file-2', '/file-3', '/next']);

    reads.slice(1).forEach((read) => read.resolve(TEXT));
    await Promise.all([...running, next]);
});

test('each machine has four reads of its own', () => {
    const first = openTransport();
    const second = openTransport();

    for (let i = 0; i < 5; i++) {
        void readFile(first.transport, { path: `/first-${i}` });
        void readFile(second.transport, { path: `/second-${i}` });
    }

    expect(first.reads).toHaveLength(4);
    expect(second.reads).toHaveLength(4);
});
