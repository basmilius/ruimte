import { FS_WRITE_PIECE_BYTES } from '@ruimte/contracts';
import { base64Of } from '@/base64';
import { fireAndForget, type Transport } from '@/transport-api/transport';
import { PieceWindow } from './piece-window';

// Enough to fill a slow line, and never a queue that what a person types waits behind.
const FIRST_IN_FLIGHT = 2;
const MOST_IN_FLIGHT = 32;

// What a person types waits behind these pieces, so they wait for each other no longer than nobody notices.
const WAIT_MS = 100;

/*
 * Sends the bytes of an upload the machine started, and aborts it on the machine when a piece fails or `between`, asked
 * before each piece, throws, so a write that stops halfway leaves the machine holding nothing for it.
 */
export async function uploadPieces(
    transport: Pick<Transport, 'request'>,
    uploadId: string,
    bytes: Uint8Array,
    between: () => void = () => undefined
): Promise<void> {
    const inFlight = new PieceWindow(FIRST_IN_FLIGHT, MOST_IN_FLIGHT, WAIT_MS);
    const onTheWay = new Set<Promise<void>>();

    try {
        for (let offset = 0; offset < bytes.byteLength; offset += FS_WRITE_PIECE_BYTES) {
            while (onTheWay.size >= inFlight.size) {
                await Promise.race(onTheWay);
            }

            between();

            const piece = bytes.subarray(offset, offset + FS_WRITE_PIECE_BYTES);
            const landed = inFlight.send();
            const sent = transport.request('fs.writePiece', { uploadId, offset, data: base64Of(piece) }).then(() => {
                onTheWay.delete(sent);
                landed();
            });
            // Another piece may fail first, and then nobody waits on this one any more.
            sent.catch(() => undefined);
            onTheWay.add(sent);
        }

        await Promise.all(onTheWay);
    } catch (error) {
        void fireAndForget('fs.writeAbort', transport.request('fs.writeAbort', { uploadId }));

        throw error;
    }
}
