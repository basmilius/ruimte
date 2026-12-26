import type { Terminal } from '@xterm/headless';

const ESCAPE = 0x1b;

/* How many bytes at the end are the start of a UTF-8 character whose rest has not come yet. */
export function unfinishedCharacter(bytes: Uint8Array): number {
    for (let back = 1; back <= Math.min(3, bytes.length); back++) {
        const byte = bytes[bytes.length - back]!;

        if ((byte & 0xc0) === 0x80) {
            continue;
        }

        const length = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1;

        return length > back ? back : 0;
    }

    return 0;
}

/* Whether the parser is between two sequences; in the middle of one, what it read so far is on no screen. */
export function parserAtRest(terminal: Terminal): boolean {
    const { _core: core } = terminal as unknown as { readonly _core: { readonly _inputHandler: { readonly _parser: { readonly currentState: number } } } };

    return core._inputHandler._parser.currentState === 0;
}

/*
 * Counts the bytes a terminal was fed and says up to where a screen of it holds them, so output that
 * is repeated from there continues the screen and never starts inside a character or a sequence.
 */
export class ParsedOffset {
    private fed: number;
    // The last bytes, since a character may take more than one read to arrive.
    private tail: Uint8Array = new Uint8Array(0);
    private lastEscape: number;

    constructor(from: number) {
        this.fed = from;
        this.lastEscape = from;
    }

    get total(): number {
        return this.fed;
    }

    feed(bytes: Uint8Array): void {
        const escape = bytes.lastIndexOf(ESCAPE);

        if (escape !== -1) {
            this.lastEscape = this.fed + escape;
        }

        this.fed += bytes.length;
        this.tail = bytes.length >= 3 ? bytes.slice(-3) : Buffer.concat([this.tail, bytes]).subarray(-3);
    }

    /* Asked when a marker is written, answered once the parser got there. */
    mark(): (atRest: boolean) => number {
        const complete = this.fed - unfinishedCharacter(this.tail);
        const { lastEscape } = this;

        return (atRest) => (atRest ? complete : lastEscape);
    }
}
