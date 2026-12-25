import { electron } from '../electron';
import { GuestQuestions, leaveQuestion, openAppQuestion } from '../guest-questions';
import { isBrowserGuest } from './guests';
import type { DesktopIpc } from './ipc';

const { app, dialog, webContents } = electron;

interface GuestQuestionsOptions {
    language(): string | undefined;
    windowOf(contents: Electron.WebContents): Electron.BrowserWindow | null;
}

export function installGuestQuestions(ipc: DesktopIpc, options: GuestQuestionsOptions): GuestQuestions<Electron.WebContents> {
    const questions = new GuestQuestions<Electron.WebContents>({
        askLeave: (guest) => {
            const window = options.windowOf(guest);

            // This dialog holds up the whole shell, so with nobody at the window, as when an agent reloads the page, the page stays.
            return window?.isFocused() ? dialog.showMessageBoxSync(window, leaveQuestion(options.language())) === 0 : null;
        },
        askOpenApp: async (guest, link) => {
            const window = options.windowOf(guest);

            if (window === null) {
                return false;
            }

            const question = openAppQuestion(options.language(), app.getApplicationNameForProtocol(link.url), link);
            const { response } = await dialog.showMessageBox(window, question);

            return response === 0;
        }
    });

    ipc.on('browser:driven', (event, id: unknown) => {
        const guest = typeof id === 'number' ? webContents.fromId(id) : undefined;

        if (guest && isBrowserGuest(guest) && event.senderFrame === event.sender.mainFrame && guest.hostWebContents === event.sender) {
            questions.driven(guest);
        }
    });

    return questions;
}
