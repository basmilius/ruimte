import type { FsReadContent, RequestMap } from '@ruimte/contracts';
import i18next from 'i18next';
import { TransportError, type Transport } from '../transport-api/transport';
import { Turns } from '../transport-api/turns';

/*
 * Four answers of the largest `fs.read` (2 MB of text, escaped) stay under the 16 MB a machine queues
 * for one client before it closes the link, also while the page is too busy to read them.
 */
const FILE_READS_AT_ONCE = 4;

type FileRequester = Pick<Transport, 'request'>;

const turnsByTransport = new WeakMap<FileRequester, Turns>();

function turnsOf(transport: FileRequester): Turns {
    const existing = turnsByTransport.get(transport);

    if (existing !== undefined) {
        return existing;
    }

    const created = new Turns(FILE_READS_AT_ONCE);
    turnsByTransport.set(transport, created);

    return created;
}

/*
 * `fs.read` with at most `FILE_READS_AT_ONCE` out per machine; the rest wait their turn. A read that
 * is aborted while it waits never goes out. One already out keeps its place until its answer lands,
 * since that answer is on its way to the client either way.
 */
export function readFile(transport: FileRequester, payload: RequestMap['fs.read']['payload'], signal?: AbortSignal): Promise<RequestMap['fs.read']['result']> {
    return turnsOf(transport).run(() => transport.request('fs.read', payload), signal);
}

/* A file read that names no version it knows. A machine answers `unchanged` only to a version, so that reply here is one this client cannot read. */
export async function readFileContent(transport: FileRequester, path: string, signal?: AbortSignal): Promise<FsReadContent> {
    const read = await readFile(transport, { path }, signal);

    if (read.kind === 'unchanged') {
        throw new TransportError('bad-reply', i18next.t('machines:connection.badReply', { type: 'fs.read' }), { request: 'fs.read' });
    }

    return read;
}
