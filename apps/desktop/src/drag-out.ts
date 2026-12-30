import { existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { isBelow } from '@adecore/utils/path';
import { projectFolderOf } from './quick-look';

/* What `native/drag-out.m` exports. */
interface DragOutModule {
    offer(windowNumber: number, paths: string[]): void;
}

/* What the shell reads to decide on the paths, without a wait in between: the drag starts right after the page's offer. */
export interface DragOutFiles {
    /* The text of the daemon's `projects.json`, or null when there is none. */
    registry(): string | null;
    /* The path with every link resolved, or null when it does not exist. */
    realpath(path: string): string | null;
}

/*
 * The files and folders a window may drag to another app. The page is not trusted with a path: only what
 * is inside the folder of the project the window shows, on this machine, once links are resolved. What
 * a dragged folder carries along anyway is left out.
 */
export function dragOutPaths(windowKey: string | null, requested: unknown, files: DragOutFiles): string[] {
    const folder = projectFolderOf(windowKey, files.registry());
    const realFolder = folder === null ? null : files.realpath(folder);

    if (realFolder === null || !Array.isArray(requested)) {
        return [];
    }

    const inside = new Set<string>();

    for (const path of requested as unknown[]) {
        const real = typeof path === 'string' && isAbsolute(path) ? files.realpath(path) : null;

        if (real !== null && isBelow(realFolder, real)) {
            inside.add(real);
        }
    }

    const paths = [...inside];

    return paths.filter((path) => !paths.some((other) => isBelow(other, path)));
}

/* The number AppKit knows a window by, from Electron's `getMediaSourceId()`, such as `window:1234:0`. */
export function windowNumberOf(mediaSourceId: string): number | null {
    const match = /^window:(\d+):/.exec(mediaSourceId);

    return match === null ? null : Number(match[1]);
}

/* Null when the file is missing or does not load, which is only logged: every drag inside the app works without it. */
export function loadDragOut(path: string): DragOutModule | null {
    if (process.platform !== 'darwin' || !existsSync(path)) {
        return null;
    }

    const loaded = { exports: {} as DragOutModule };

    try {
        process.dlopen(loaded, path);
    } catch (error) {
        console.error('[drag-out]', error);

        return null;
    }

    return loaded.exports;
}
