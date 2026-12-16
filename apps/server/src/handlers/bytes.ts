import { promisify } from 'node:util';
import { deflateRaw } from 'node:zlib';
import { BYTES_COMPRESS_MIN_BYTES, encodeBytesReply, isCompressibleMime } from '@ruimte/contracts';
import type { Area } from '../area.ts';
import { readBytes, type ByteSources } from '../bytes/read-bytes.ts';
import type { MachineHome } from '../disk/machine-home.ts';
import { BinaryReply, type Dispatcher } from '../dispatcher.ts';

const compressRaw = promisify(deflateRaw);

export interface BytesDeps {
    sources: ByteSources;
    machineHome: Pick<MachineHome, 'refuse'>;
}

export function bytesArea(deps: BytesDeps): Area {
    return { name: 'bytes', handlers: (dispatcher) => registerRequests(dispatcher, deps) };
}

function registerRequests(dispatcher: Dispatcher, { sources, machineHome }: BytesDeps): void {
    dispatcher.register('bytes.read', async (payload, client) => {
        if (payload.resource.kind === 'file') {
            await machineHome.refuse(payload.resource.path);
        }

        const { bytes, ...header } = await readBytes(sources, payload, client.id);

        if (payload.binary === true && client.sendBinary) {
            // A client on this machine gains nothing from fewer bytes, so deflating for it only costs CPU on both ends.
            const overNetwork = (client.access?.reachability ?? 'loopback') !== 'loopback';

            if (overNetwork && payload.acceptEncoding === 'deflate-raw' && bytes.byteLength >= BYTES_COMPRESS_MIN_BYTES && isCompressibleMime(header.mime)) {
                const compressed = await compressRaw(bytes);

                if (compressed.byteLength < bytes.byteLength) {
                    return new BinaryReply((id) => encodeBytesReply(id, { ...header, encoding: 'deflate-raw' }, compressed));
                }
            }

            return new BinaryReply((id) => encodeBytesReply(id, header, bytes));
        }

        return { ...header, data: Buffer.from(bytes).toString('base64') };
    });
}
