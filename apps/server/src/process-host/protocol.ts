import type { PtySpawnOptions } from '../pty/pty.ts';
import type { ChatMessage, ChatRequest, HeldChat } from './chat-protocol.ts';

/*
 * What the daemon and its process host say to each other over a Unix socket. A host outlives the
 * build that started it and is spoken to by later ones, so a message only gains optional fields and
 * an unknown one is skipped; `HOST_PROTOCOL` moves only for a change an older host cannot be spoken to with.
 */
export const HOST_PROTOCOL = 1;

/* The argument that makes the daemon's binary run as a host instead, before the path of its socket. */
export const HOST_COMMAND = 'process-host';

/* What a host prints on stdout once its socket answers. */
export const HOST_READY = 'ready';

export interface HostedProcess {
    id: number;
    pid: number;
    cols: number;
    rows: number;
    /* What the daemon left with it, for the next one. */
    note: string | null;
    /* Where the output the host still holds begins, counted in bytes from the start of the process. */
    from: number;
    exitCode: number | null;
}

export type HostRequest =
    | { type: 'spawn'; request: number; options: PtySpawnOptions }
    /* Sends what the host holds of the output, then what follows. */
    | { type: 'follow'; id: number }
    | { type: 'write'; id: number; data: string }
    | { type: 'resize'; id: number; cols: number; rows: number }
    | { type: 'kill'; id: number; signal: NodeJS.Signals }
    | { type: 'remember'; id: number; note: string }
    /* The output up to here is on the daemon's screen, so more may come. */
    | { type: 'read'; id: number; offset: number }
    /* The output up to here is in a snapshot on disk, so no later daemon needs it. */
    | { type: 'saved'; id: number; offset: number }
    /* The daemon heard the exit. */
    | { type: 'forget'; id: number }
    /* Starts nothing more, and exits once its last process has. */
    | { type: 'retire' }
    /* Ends every process and exits. */
    | { type: 'end' }
    | ChatRequest;

export type HostMessage =
    | { type: 'hello'; protocol: number; build: string | null; pid: number; processes: HostedProcess[]; chats?: HeldChat[] }
    /* Another daemon holds this host. */
    | { type: 'taken' }
    | { type: 'spawned'; request: number; id: number; pid: number }
    | { type: 'refused'; request: number; message: string }
    | { type: 'exit'; id: number; exitCode: number }
    | ChatMessage;

export interface HostOutput {
    id: number;
    offset: number;
    bytes: Uint8Array;
}

export type Frame = { kind: 'message'; message: unknown } | { kind: 'output'; output: HostOutput };

const LENGTH_BYTES = 4;
const MESSAGE = 0;
const OUTPUT = 1;
// The kind, the process and the offset, before the bytes themselves.
const OUTPUT_HEAD = 1 + 4 + 8;

export function encodeMessage(message: HostRequest | HostMessage): Uint8Array {
    const json = Buffer.from(JSON.stringify(message), 'utf8');
    const frame = Buffer.allocUnsafe(LENGTH_BYTES + 1 + json.length);
    frame.writeUInt32LE(1 + json.length, 0);
    frame.writeUInt8(MESSAGE, LENGTH_BYTES);
    json.copy(frame, LENGTH_BYTES + 1);

    return frame;
}

export function encodeOutput({ id, offset, bytes }: HostOutput): Uint8Array {
    const frame = Buffer.allocUnsafe(LENGTH_BYTES + OUTPUT_HEAD + bytes.length);
    frame.writeUInt32LE(OUTPUT_HEAD + bytes.length, 0);
    frame.writeUInt8(OUTPUT, LENGTH_BYTES);
    frame.writeUInt32LE(id, LENGTH_BYTES + 1);
    frame.writeDoubleLE(offset, LENGTH_BYTES + 5);
    frame.set(bytes, LENGTH_BYTES + OUTPUT_HEAD);

    return frame;
}

function decode(body: Buffer): Frame | null {
    switch (body.readUInt8(0)) {
        case MESSAGE:
            return { kind: 'message', message: JSON.parse(body.toString('utf8', 1)) };
        case OUTPUT:
            return { kind: 'output', output: { id: body.readUInt32LE(1), offset: body.readDoubleLE(5), bytes: body.subarray(OUTPUT_HEAD) } };
        default:
            return null;
    }
}

/* Cuts what a socket delivers back into frames. */
export function frameReader(onFrame: (frame: Frame) => void): (chunk: Uint8Array) => void {
    let pending: Buffer = Buffer.alloc(0);

    return (chunk) => {
        pending = pending.length === 0 ? Buffer.from(chunk) : Buffer.concat([pending, chunk]);
        let at = 0;

        while (pending.length - at >= LENGTH_BYTES) {
            const end = at + LENGTH_BYTES + pending.readUInt32LE(at);

            if (pending.length < end) {
                break;
            }

            const frame = decode(pending.subarray(at + LENGTH_BYTES, end));
            at = end;

            if (frame !== null) {
                onFrame(frame);
            }
        }

        pending = pending.subarray(at);
    };
}
