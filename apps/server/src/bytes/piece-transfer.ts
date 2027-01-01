import { BYTES_CHUNK_MAX, PieceWindow } from '@ruimte/contracts';

const FIRST_IN_FLIGHT = 3;

// 4 MiB of pieces, which fills 300 Mbit/s to a machine 100 ms away and is the most a transfer holds in memory.
const MOST_IN_FLIGHT = 16;

// Only a stop or another transfer waits behind these pieces, so they may wait for each other to keep the line full.
const WAIT_MS = 300;

interface TransferPiece {
    size: number;
    offset: number;
    bytes: Uint8Array;
}

interface ReadPiecesOptions {
    size: number;
    read(offset: number, length: number): Promise<TransferPiece>;
    /* Gets the pieces one at a time and in order. */
    accept(bytes: Uint8Array, offset: number): Promise<void>;
    /* What to throw for a piece that is not of this transfer. */
    damaged(): Error;
    /* Asks for the last piece only once every other one landed, for a sender that drops the file after it. */
    lastAlone?: boolean;
}

/* Reads `size` bytes of another machine with several pieces on their way at a time. */
export async function readPieces({ size, read, accept, damaged, lastAlone = false }: ReadPiecesOptions): Promise<void> {
    const inFlight = new PieceWindow(FIRST_IN_FLIGHT, MOST_IN_FLIGHT, WAIT_MS);
    const queue: Array<{ offset: number; piece: Promise<TransferPiece> }> = [];
    const failures: unknown[] = [];
    let next = 0;

    for (let offset = 0; offset < size;) {
        // The pieces before one that failed still land, and the read ends at it, so nothing more is asked for.
        while (failures.length === 0 && queue.length < inFlight.size && next < size) {
            if (lastAlone && next + BYTES_CHUNK_MAX >= size && queue.length > 0) {
                break;
            }

            const landed = inFlight.send();
            const piece = read(next, Math.min(BYTES_CHUNK_MAX, size - next)).then((answer) => {
                landed();

                return answer;
            });
            piece.catch((error: unknown) => failures.push(error));
            queue.push({ offset: next, piece });
            next += BYTES_CHUNK_MAX;
        }

        const piece = await queue.shift()!.piece;
        const { byteLength } = piece.bytes;

        if (piece.size !== size || piece.offset !== offset || byteLength === 0 || offset + byteLength > size) {
            throw damaged();
        }

        await accept(piece.bytes, offset);
        offset += byteLength;

        if (offset < size && (queue[0]?.offset ?? next) !== offset) {
            // A short piece leaves the ones already asked for at the wrong offsets, so the read goes on from here.
            await Promise.allSettled(queue.map((pending) => pending.piece));

            if (failures.length > 0) {
                throw failures[0];
            }

            queue.length = 0;
            next = offset;
        }
    }
}

interface SendPiecesOptions {
    size: number;
    load(offset: number, end: number): Promise<Uint8Array>;
    send(offset: number, bytes: Uint8Array): Promise<void>;
}

/*
 * Sends `size` bytes to another machine in order, with several pieces on their way at a time. The first
 * goes alone, since the machine makes room for the file on it or refuses the whole transfer.
 */
export async function sendPieces({ size, load, send }: SendPiecesOptions): Promise<void> {
    const inFlight = new PieceWindow(FIRST_IN_FLIGHT, MOST_IN_FLIGHT, WAIT_MS);
    const queue: Array<Promise<void>> = [];
    const failures: unknown[] = [];

    for (let offset = 0; offset < size; offset += BYTES_CHUNK_MAX) {
        const bytes = await load(offset, Math.min(offset + BYTES_CHUNK_MAX, size));

        if (failures.length > 0) {
            throw failures[0];
        }

        const landed = inFlight.send();
        const sent = send(offset, bytes).then(landed);
        sent.catch((error: unknown) => failures.push(error));
        queue.push(sent);

        while (queue.length >= (offset === 0 ? 1 : inFlight.size)) {
            await queue.shift();
        }
    }

    await Promise.all(queue);
}
