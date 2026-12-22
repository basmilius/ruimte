import { CaptureHolds, captureQuestion } from '../capture-holds';
import { electron } from '../electron';
import type { DesktopIpc } from './ipc';

const { dialog } = electron;

interface CaptureHoldsOptions {
    language(): string | undefined;
    window(id: number): Electron.BrowserWindow | undefined;
}

export function installCaptureHolds(ipc: DesktopIpc, options: CaptureHoldsOptions): CaptureHolds {
    const holds = new CaptureHolds({
        ask: async (recording) => {
            const { answers, ...question } = captureQuestion(recording, options.language());
            const { response } = await dialog.showMessageBox(question);

            return answers[response] ?? null;
        },
        tell: (windowId, answer) => options.window(windowId)?.webContents.send('capture:hold-answer', answer),
        later: (run, ms) => {
            const timer = setTimeout(run, ms);

            return () => clearTimeout(timer);
        }
    });

    ipc.on('capture:hold', (event, hold: unknown) => {
        const window = ipc.senderWindow(event);

        if (window !== null) {
            holds.set(window.id, hold === 'recording' || hold === 'unsaved' ? hold : null);
        }
    });

    return holds;
}
