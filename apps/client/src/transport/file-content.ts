import type { FsReadContent, RequestMap } from '@ruimte/contracts';
import i18next from 'i18next';
import { TransportError, type Transport } from '../transport-api/transport';

/*
 * Four answers of the largest `fs.read` (2 MB of text, escaped) stay under the 16 MB a machine queues
 * for one client before it closes the link, also while the page is too busy to read them.
 */
export const FILE_READS_AT_ONCE = 4;

type FileRequester = Pick<Transport, 'request'>;

interface ReadSlots {
    running: number;
    waiting: (() => void)[];
}

const slotsByTransport = new WeakMap<FileRequester, ReadSlots>();

function slotsOf(transport: FileRequester): ReadSlots {
    const existing = slotsByTransport.get(transport);

    if (existing !== undefined) {
        return existing;
    }

    const created: ReadSlots = { running: 0, waiting: [] };
    slotsByTransport.set(transport, created);

    return created;
}

/*
 * `fs.read` with at most `FILE_READS_AT_ONCE` out per machine; the rest wait their turn. A read that
 * is aborted while it waits never goes out. One already out keeps its place until its answer lands,
 * since that answer is on its way to the client either way.
 */
export function readFile(transport: FileRequester, payload: RequestMap['fs.read']['payload'], signal?: AbortSignal): Promise<RequestMap['fs.read']['result']> {
    const slots = slotsOf(transport);

    return new Promise((resolve, reject) => {
        const start = () => {
            signal?.removeEventListener('abort', leave);
            slots.running += 1;

            void transport
                .request('fs.read', payload)
                .then(resolve, reject)
                .finally(() => {
                    slots.running -= 1;
                    slots.waiting.shift()?.();
                });
        };

        const leave = () => {
            slots.waiting.splice(slots.waiting.indexOf(start), 1);
            reject(signal?.reason);
        };

        if (signal?.aborted) {
            reject(signal.reason);

            return;
        }

        if (slots.running < FILE_READS_AT_ONCE) {
            start();

            return;
        }

        slots.waiting.push(start);
        signal?.addEventListener('abort', leave, { once: true });
    });
}

/* A file read that names no version it knows. A machine answers `unchanged` only to a version, so that reply here is one this client cannot read. */
export async function readFileContent(transport: FileRequester, path: string, signal?: AbortSignal): Promise<FsReadContent> {
    const read = await readFile(transport, { path }, signal);

    if (read.kind === 'unchanged') {
        throw new TransportError('bad-reply', i18next.t('machines:connection.badReply', { type: 'fs.read' }), { request: 'fs.read' });
    }

    return read;
}
