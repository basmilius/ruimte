import type { CloseAnswer } from '@ruimte/desktop-bridge';
import type { DialogQuestion } from '../dialog-question';
import { isDutch } from '../is-dutch';
import { WindowClosing } from '../window-closing';
import type { DesktopIpc } from './ipc';

const ANSWERS: readonly CloseAnswer[] = ['ready', 'asking', 'close', 'stay'];

type LoseTextQuestion = Omit<DialogQuestion, 'detail'>;

interface WindowClosingOptions {
    language(): string | undefined;
    window(id: number): Electron.BrowserWindow | undefined;

    /* Asks in a system dialog on the window; answers the index of the button. */
    ask(window: Electron.BrowserWindow, question: LoseTextQuestion): Promise<number>;
}

function loseTextQuestion(files: readonly string[], language: string | undefined): LoseTextQuestion {
    const dutch = isDutch(language);
    const only = files.length === 1 ? files[0] : null;

    return {
        type: 'question',
        buttons: dutch ? ['Annuleren', 'Sluiten zonder opslaan'] : ['Cancel', 'Close without saving'],
        defaultId: 0,
        cancelId: 0,
        message: dutch
            ? `Als je dit venster sluit, verlies je niet-opgeslagen tekst in ${only ?? `${files.length} bestanden`}.`
            : `Closing this window loses your unsaved text in ${only ?? `${files.length} files`}.`
    };
}

export function installWindowClosing(ipc: DesktopIpc, options: WindowClosingOptions): WindowClosing {
    const closing = new WindowClosing({
        tell: (windowId) => options.window(windowId)?.webContents.send('window:closing'),
        stays: (windowId) => options.window(windowId)?.webContents.send('window:stays-open'),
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

    // Electron fires no `close` for a page's own `window.close()`, which would skip every question.
    ipc.on('window:close', (event) => ipc.senderWindow(event)?.close());

    ipc.on('window:close-answer', (event, answer: unknown) => {
        const window = ipc.senderWindow(event);
        const known = ANSWERS.find((each) => each === answer);

        if (window !== null && known !== undefined) {
            closing.take(window.id, known);
        }
    });

    ipc.handle('window:ask-lose-text', async (event, files: unknown) => {
        const window = ipc.senderWindow(event);

        if (window === null || !Array.isArray(files) || files.length === 0 || !files.every((file) => typeof file === 'string')) {
            return false;
        }

        return (await options.ask(window, loseTextQuestion(files, options.language()))) === 1;
    });

    return closing;
}
