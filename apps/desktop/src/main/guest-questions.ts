import { electron } from '../electron';
import { GuestQuestions, leaveQuestion, openAppQuestion } from '../guest-questions';
import { guestOf, type GuestDialogOptions } from './guests';
import type { DesktopIpc } from './ipc';

const { app, dialog } = electron;

interface GuestQuestionsOptions extends GuestDialogOptions {
    isAgentControlled(guest: Electron.WebContents): boolean;
}

export function installGuestQuestions(ipc: DesktopIpc, options: GuestQuestionsOptions): GuestQuestions<Electron.WebContents> {
    const questions = new GuestQuestions<Electron.WebContents>({
        isAgentControlled: options.isAgentControlled,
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
        const guest = guestOf(event, id);

        if (guest !== null) {
            questions.driven(guest);
        }
    });

    return questions;
}
