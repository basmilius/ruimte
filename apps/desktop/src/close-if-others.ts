import type { BrowserWindow } from 'electron';

interface ClosableWindow extends Pick<BrowserWindow, 'close' | 'isDestroyed'> {
    webContents: { once(event: 'will-prevent-unload', listener: () => void): unknown };
}

interface CloseIfOthersOptions<Window> {
    windows(): readonly Window[];

    /* Runs after the current call, so the reply reaches the page before its window goes. */
    later(run: () => void): void;
}

/* Closes a window whose page has nothing left to show, unless it is the last one; false when it stays. */
export function createCloseIfOthers<Window extends ClosableWindow>(options: CloseIfOthersOptions<Window>): (window: Window) => boolean {
    // Told to close and still open, so two pages that ask in the same moment do not count on each other.
    const closing = new Set<Window>();

    return (window) => {
        const open = options.windows();

        for (const other of closing) {
            if (!open.includes(other)) {
                closing.delete(other);
            }
        }

        if (!open.some((other) => other !== window && !closing.has(other))) {
            return false;
        }

        if (!closing.has(window)) {
            closing.add(window);
            window.webContents.once('will-prevent-unload', () => closing.delete(window));
        }

        options.later(() => {
            if (!window.isDestroyed()) {
                window.close();
            }
        });

        return true;
    };
}
