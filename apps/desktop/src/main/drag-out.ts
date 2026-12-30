import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { dragOutPaths, loadDragOut, windowNumberOf, type DragOutFiles } from '../drag-out';
import type { DesktopIpc } from './ipc';

function orNull(read: () => string): string | null {
    try {
        return read();
    } catch {
        return null;
    }
}

export function installDragOut(
    ipc: DesktopIpc,
    options: { modulePath: string; ruimteHome: string; keyOf: (window: Electron.BrowserWindow) => string | null }
): void {
    const dragOut = loadDragOut(options.modulePath);

    const files: DragOutFiles = {
        registry: () => orNull(() => readFileSync(join(options.ruimteHome, 'projects.json'), 'utf8')),
        realpath: (path) => orNull(() => realpathSync(path))
    };

    ipc.on('drag-out:offer', (event, requested: unknown) => {
        const window = ipc.senderWindow(event);
        const windowNumber = window === null ? null : windowNumberOf(window.getMediaSourceId());

        if (window !== null && windowNumber !== null) {
            dragOut?.offer(windowNumber, dragOutPaths(options.keyOf(window), requested, files));
        }
    });
}
