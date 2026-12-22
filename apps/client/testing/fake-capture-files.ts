import { isCaptureName, type CaptureFilesBridge } from '@ruimte/desktop-bridge';

export interface FakeFiles extends CaptureFilesBridge {
    begun: { name: string; mime: string }[];
    pieces: number[];
    ended: string[];
    aborted: string[];

    /* Pieces handed over as a view of a larger buffer, which would carry all of it across to the shell. */
    viewPieces: number;

    written(): Uint8Array;
}

/* Downloads in memory; `failWrite` fails that write, counted over every write, so a retry gets through. */
export function fakeFiles(options: { failWrite?: number; failBegin?: boolean } = {}): FakeFiles {
    const chunks: Uint8Array[] = [];
    let writes = 0;

    const files: FakeFiles = {
        begun: [],
        pieces: [],
        ended: [],
        aborted: [],
        viewPieces: 0,
        written: () => {
            const all = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.byteLength, 0));
            let offset = 0;

            for (const chunk of chunks) {
                all.set(chunk, offset);
                offset += chunk.byteLength;
            }

            return all;
        },
        begin: async (name, mime) => {
            if (options.failBegin) {
                throw new Error('Downloads is not writable');
            }

            // As the shell does.
            if (!isCaptureName(name, mime)) {
                throw new Error('Refused');
            }

            files.begun.push({ name, mime });

            return `write-${files.begun.length}`;
        },
        write: async (_id, bytes) => {
            if (writes++ === options.failWrite) {
                throw new Error('Disk full');
            }

            if (bytes.byteOffset !== 0 || bytes.buffer.byteLength !== bytes.byteLength) {
                files.viewPieces++;
            }

            files.pieces.push(bytes.byteLength);
            chunks.push(bytes);
        },
        end: async (id) => {
            files.ended.push(id);

            return `/Users/person/Downloads/${files.begun.at(-1)?.name}`;
        },
        abort: async (id) => {
            files.aborted.push(id);
        },
        reveal: async () => true,
        folder: async () => ({ path: '/Users/person/Downloads', chosen: false }),
        chooseFolder: async () => null,
        resetFolder: async () => ({ path: '/Users/person/Downloads', chosen: false })
    };

    return files;
}
