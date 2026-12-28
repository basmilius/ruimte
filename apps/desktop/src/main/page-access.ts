import { electron } from '../electron';
import { certificateQuestion, GuestCertificates } from '../guest-certificates';
import { GuestSignIns, parseSignInAnswer } from '../guest-sign-in';
import { guestOf, isBrowserGuest, type GuestDialogOptions } from './guests';
import type { DesktopIpc } from './ipc';

const { app, dialog } = electron;

/* What lets a browser page load once a person said so: a name and password, and a certificate this computer does not trust. */
export function installPageAccess(ipc: DesktopIpc, options: GuestDialogOptions): void {
    const signIns = new GuestSignIns<Electron.WebContents>((guest, request) => {
        const host = guest.isDestroyed() ? null : guest.hostWebContents;

        if (host && !host.isDestroyed()) {
            host.send('browser:sign-in', { webContentsId: guest.id, request });
        }
    });

    const certificates = new GuestCertificates<Electron.WebContents>(async (guest, certificate) => {
        const window = options.windowOf(guest);

        if (window === null) {
            return false;
        }

        const { response } = await dialog.showMessageBox(window, certificateQuestion(options.language(), certificate));

        return response === 0;
    });

    app.on('web-contents-created', (_event, contents) => {
        if (!isBrowserGuest(contents)) {
            return;
        }

        signIns.watch(contents);
        contents.on('did-start-navigation', (details) => {
            if (details.isMainFrame && !details.isSameDocument) {
                certificates.left(contents);
            }
        });
    });

    app.on('login', (event, contents, details, authInfo, callback) => {
        if (contents === null || !isBrowserGuest(contents)) {
            return;
        }

        // Electron passes `isMainFrame` but leaves it out of its documentation and types.
        const { url, isRequestForNavigation, isMainFrame = isRequestForNavigation } = details as typeof details & { isMainFrame?: boolean };

        if (signIns.ask(contents, { url, isMainFrame, isProxy: authInfo.isProxy }, callback)) {
            event.preventDefault();
        }
    });

    app.on('certificate-error', (event, contents, url, _error, certificate, callback, isMainFrame) => {
        if (isBrowserGuest(contents) && certificates.trusts(contents, { url, fingerprint: certificate.fingerprint }, isMainFrame)) {
            event.preventDefault();
            callback(true);
        }
    });

    ipc.on('browser:sign-in-answer', (event, value: unknown) => {
        const answer = parseSignInAnswer(value);
        const guest = answer === null ? null : guestOf(event, answer.webContentsId);

        if (answer !== null && guest !== null) {
            signIns.answer(guest, answer.id, answer.credentials);
        }
    });

    ipc.handle('browser:accept-certificate', async (event, id: unknown) => {
        const guest = guestOf(event, id);

        return guest !== null && certificates.accept(guest);
    });
}
