import type { CloseAnswer } from '@ruimte/desktop-bridge';
import { WindowClosing } from '../window-closing';
import type { DesktopIpc } from './ipc';

const ANSWERS: readonly CloseAnswer[] = ['ready', 'asking', 'close', 'stay'];

interface WindowClosingOptions {
    window(id: number): Electron.BrowserWindow | undefined;
}

export function installWindowClosing(ipc: DesktopIpc, options: WindowClosingOptions): WindowClosing {
    const closing = new WindowClosing({
        tell: (windowId) => options.window(windowId)?.webContents.send('window:closing'),
        show: (windowId) => {
            const window = options.window(windowId);

            if (window?.isMinimized()) {
                window.restore();
            }

            // A tab drag leaves the window it closes faded out.
            window?.setOpacity(1);
            window?.show();
            window?.focus();
        },
        later: (run, ms) => {
            const timer = setTimeout(run, ms);

            return () => clearTimeout(timer);
        }
    });

    ipc.on('window:close-answer', (event, answer: unknown) => {
        const window = ipc.senderWindow(event);
        const known = ANSWERS.find((each) => each === answer);

        if (window !== null && known !== undefined) {
            closing.take(window.id, known);
        }
    });

    return closing;
}
