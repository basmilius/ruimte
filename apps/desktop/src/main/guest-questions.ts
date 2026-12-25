import { electron } from '../electron';
import { GuestQuestions, leaveQuestion, openAppQuestion } from '../guest-questions';

const { app, dialog } = electron;

interface GuestQuestionsOptions {
    language(): string | undefined;
    windowOf(contents: Electron.WebContents): Electron.BrowserWindow | null;
}

export function createGuestQuestions(options: GuestQuestionsOptions): GuestQuestions<Electron.WebContents> {
    return new GuestQuestions({
        askLeave: (guest) => {
            const window = options.windowOf(guest);

            // This dialog holds up the whole shell, so with nobody at the window, as when an agent reloads the page, the page stays.
            return window !== null && window.isFocused() && dialog.showMessageBoxSync(window, leaveQuestion(options.language())) === 0;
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
}
