import type { FsFindInFilePayload, FsFindInFileResult, FsLineIndexPayload, FsLineIndexResult } from '@ruimte/contracts';
import { TransportError } from '@/transport-api/transport';
import type { FakeMachine } from './fake-machine';

/* A text file on the fake machine that is only answered in parts, a few thousand bytes at a time. `text` may change under a test. */
export interface PartedFile {
    text: string;
    mtime: number;
}

const SCAN = 200_000;

export function servePartedFile(machine: FakeMachine, file: PartedFile): void {
    const bytes = (): Buffer => Buffer.from(file.text);
    const check = (offset: number): string =>
        bytes()
            .subarray(Math.max(0, offset - 4096), offset)
            .toString('base64')
            .slice(-64);

    machine.answer('fs.read', () => ({ kind: 'too-large' as const, size: bytes().length, mtime: file.mtime }));

    machine.answer('fs.lineIndex', (payload: FsLineIndexPayload): FsLineIndexResult => {
        const all = bytes();

        if (payload.offset > all.length || (payload.check !== undefined && payload.check !== check(payload.offset))) {
            throw new TransportError('changed', 'That file changed');
        }

        const next = Math.min(all.length, payload.offset + SCAN);
        const offsets: number[] = [];
        const lines: number[] = [];
        let { mark } = payload;
        let breaks = 0;

        for (let i = payload.offset; i < next; i += 1) {
            if (all[i] === 10) {
                breaks += 1;

                if (i + 1 - mark >= payload.stride) {
                    offsets.push(i + 1);
                    lines.push(breaks);
                    mark = i + 1;
                }
            }
        }

        return { size: all.length, next, breaks, offsets, lines, check: check(next) };
    });

    machine.answer('bytes.read', ({ offset, length }) => ({
        mime: 'text/plain; charset=utf-8',
        size: bytes().length,
        version: String(file.mtime),
        offset,
        data: bytes()
            .subarray(offset, offset + length)
            .toString('base64')
    }));

    machine.answer('fs.findInFile', ({ query }: FsFindInFilePayload): FsFindInFileResult => {
        const matches = file.text
            .split('\n')
            .flatMap((line, number) => (line.includes(query) ? [{ line: number, column: line.indexOf(query), length: query.length }] : []));

        return { size: bytes().length, matches, next: bytes().length, breaks: file.text.split('\n').length - 1 };
    });
}
