import { open } from 'node:fs/promises';
import { FS_SCAN_MAX_BYTES, type FsFindInFileResult } from '@ruimte/contracts';
import { findLines } from './find-lines.ts';

/* The search in one file, on a thread of its own for the reason `grep-worker.ts` has one. */
declare const self: Worker;

export interface FindWorkerRequest {
    path: string;
    source: string;
    flags: string;
    offset: number;
    limit: number;
}

export type FindWorkerMessage = { result: FsFindInFileResult } | { failed: string };

async function search({ path, source, flags, offset, limit }: FindWorkerRequest): Promise<FsFindInFileResult> {
    const handle = await open(path, 'r');

    try {
        return await findLines(handle, new RegExp(source, flags), offset, limit, FS_SCAN_MAX_BYTES);
    } finally {
        await handle.close();
    }
}

self.onmessage = (event: MessageEvent<FindWorkerRequest>) => {
    search(event.data).then(
        (result) => self.postMessage({ result } satisfies FindWorkerMessage),
        (e: unknown) => self.postMessage({ failed: e instanceof Error ? e.message : String(e) } satisfies FindWorkerMessage)
    );
};
