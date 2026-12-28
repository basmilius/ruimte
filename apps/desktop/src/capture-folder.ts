import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { writeAtomicSync } from '@adecore/utils/fs';
import type { CaptureFolder } from '@ruimte/desktop-bridge';

function isFolder(path: string): boolean {
    try {
        return statSync(path).isDirectory();
    } catch {
        // Gone, or in a place the app may not read.
        return false;
    }
}

/*
 * Where recordings and screenshots go. The shell keeps the choice and takes a new one only from its own
 * folder dialog, so a page still never names a place to write to.
 */
export class CaptureFolderStore {
    private readonly file: string;
    private readonly downloads: () => string;

    constructor(file: string, downloads: () => string) {
        this.file = file;
        this.downloads = downloads;
    }

    /* A chosen folder that is gone, such as one on a disk that is not connected, gives way to Downloads until it is back. */
    current(): CaptureFolder {
        const chosen = this.read();

        return chosen !== null && isFolder(chosen) ? { path: chosen, chosen: true } : { path: this.downloads(), chosen: false };
    }

    /* Null goes back to Downloads. */
    choose(path: string | null): CaptureFolder {
        mkdirSync(dirname(this.file), { recursive: true });
        writeAtomicSync(this.file, `${JSON.stringify({ path }, null, 2)}\n`);

        return this.current();
    }

    private read(): string | null {
        try {
            const stored = JSON.parse(readFileSync(this.file, 'utf8')) as { path?: unknown } | null;

            return typeof stored?.path === 'string' && isAbsolute(stored.path) ? stored.path : null;
        } catch {
            return null;
        }
    }
}
