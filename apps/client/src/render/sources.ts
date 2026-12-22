import { BYTES_READ_MAX_BYTES, extensionErrorCodeOf, extensionProjectPath, type ExtensionErrorCode } from '@ruimte/contracts';
import { createContext, useContext } from 'react';
import { RenderError } from '@/render-port/render-port';
import { drawsImageMime } from '@/surface/panels/file-kind';
import { TransportError } from '@/transport';
import { FileBytesError, readFileWithin } from '@/transport-api/file-bytes';
import { readFilePiece } from '@/transport-api/piece';
import type { Transport } from '@/transport-api/transport';

/* Where what the stage draws reads its files: the machine the call began on, inside the project folder. */
export interface StageSources {
    link: Transport;
    within: string;
    /* Throws a `RenderError` for a file of the project whoever asked for the export may not read, asked before each read. */
    judge: (path: string) => Promise<void>;
}

export const StageSourcesContext = createContext<StageSources | null>(null);

export function useStageSources(): StageSources {
    const sources = useContext(StageSourcesContext);

    if (sources === null) {
        throw new Error('Something of the render stage is drawn outside it');
    }

    return sources;
}

export interface Failure {
    code: ExtensionErrorCode;
    message: string;
}

export function failureOf(e: unknown): Failure {
    if (e instanceof RenderError || e instanceof FileBytesError) {
        return { code: e.code, message: e.message };
    }

    if (e instanceof TransportError) {
        return { code: extensionErrorCodeOf(e.code), message: e.message };
    }

    return { code: 'failed', message: e instanceof Error ? e.message : String(e) };
}

/*
 * The bytes of a file inside the project, read whole over `fs.readBytes`, never from an open editor. The machine holds
 * the real path to the real project folder, and a path that leaves it, or a render without a project, is refused here
 * before anything is asked: this is the one way the stage reaches a machine's files (the root `CLAUDE.md`).
 */
export async function readStageFile(sources: StageSources, path: string): Promise<{ bytes: Uint8Array; mime: string }> {
    return readFileWithin(sources.link, { path: await judgedPathOf(sources, path), within: sources.within }, { maxBytes: BYTES_READ_MAX_BYTES });
}

async function judgedPathOf(sources: StageSources, path: string): Promise<string> {
    const full = sources.within === '' ? null : extensionProjectPath(sources.within, path);

    if (full === null) {
        throw new RenderError('outside-project', `${path} is outside the project folder`);
    }

    await sources.judge(full);

    return full;
}

/*
 * How much of a file of text a frame on a canvas reads: more than any frame shows, so one large file costs the canvas no
 * more than its frame. Its lines are held too (`FRAME_HEAD_LINES`), so a file of short lines draws no more than it shows.
 */
export const FRAME_HEAD_BYTES = 64 * 1024;
export const FRAME_HEAD_LINES = 400;

/*
 * The beginning of a file for a frame on a canvas. A picture is read whole, since no beginning of one draws, and one
 * past the read limit answers `limit`, which the frame then says.
 */
export async function readStageFileHead(sources: StageSources, path: string): Promise<{ bytes: Uint8Array; mime: string }> {
    const full = await judgedPathOf(sources, path);
    const head = await readFilePiece(sources.link, { path: full, within: sources.within, offset: 0, length: FRAME_HEAD_BYTES });

    if (head.bytes.byteLength < head.size && drawsImageMime(head.mime)) {
        return readFileWithin(sources.link, { path: full, within: sources.within }, { maxBytes: BYTES_READ_MAX_BYTES });
    }

    return { bytes: head.bytes, mime: head.mime };
}
