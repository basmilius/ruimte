import type { FsReadContent } from '@ruimte/contracts';
import i18next from 'i18next';
import { TransportError, type Transport } from '../transport-api/transport';

/* A file read that names no version it knows. A machine answers `unchanged` only to a version, so that reply here is one this client cannot read. */
export async function readFileContent(transport: Pick<Transport, 'request'>, path: string): Promise<FsReadContent> {
    const read = await transport.request('fs.read', { path });

    if (read.kind === 'unchanged') {
        throw new TransportError('bad-reply', i18next.t('machines:connection.badReply', { type: 'fs.read' }), { request: 'fs.read' });
    }

    return read;
}
