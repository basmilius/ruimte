import { expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import { createCloseIfOthers } from './close-if-others';

/* Two or more open windows whose close waits for `runLater`, as the shell's does for the reply to the page. */
function rig(count: number) {
    const later: (() => void)[] = [];

    const open = Array.from({ length: count }, () => {
        const page = new EventEmitter();

        const window = {
            refuses: false,
            webContents: { once: (_event: 'will-prevent-unload', listener: () => void) => page.once('will-prevent-unload', listener) },
            isDestroyed: () => !open.includes(window),
            close: () => {
                if (window.refuses) {
                    page.emit('will-prevent-unload');
                } else {
                    open.splice(open.indexOf(window), 1);
                }
            }
        };

        return window;
    });

    return {
        open,
        close: createCloseIfOthers({ windows: () => open, later: (run) => void later.push(run) }),
        runLater: () => later.splice(0).forEach((run) => run())
    };
}

test('two windows that ask in the same moment never both close', () => {
    const { open, close, runLater } = rig(2);
    const [first, second] = [open[0]!, open[1]!];

    expect(close(first)).toBe(true);
    expect(close(second)).toBe(false);
    runLater();

    expect(open).toEqual([second]);
});

test('a window that refuses to close counts as open again', () => {
    const { open, close, runLater } = rig(2);
    const [first, second] = [open[0]!, open[1]!];
    first.refuses = true;

    close(first);
    runLater();

    expect(close(second)).toBe(true);
    runLater();

    expect(open).toEqual([first]);
});
