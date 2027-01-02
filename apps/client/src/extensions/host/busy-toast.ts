import type { ToastInput } from '@adecore/ui';
import i18next from 'i18next';
import { desktop } from '@/desktop/bridge';
import { basenameOf } from '@/paths/file-path';
import { fileManagerName } from '@/state/server';
import { useToasts, type Toast } from '@/state/toasts';
import type * as PublicClient from '../../../../../packages/extension/client';

export interface OpenBusyToast {
    /* What the extension gets; it says nothing more once the toast has its outcome or closed. */
    handle: PublicClient.BusyToast;

    /* Says where a save went, in Ruimte's own words. */
    saved(path: string): void;

    /* Takes the toast away while it still says busy, and never an outcome. */
    close(): void;
}

async function showInFileManager(reveal: (path: string) => Promise<boolean>, path: string): Promise<void> {
    const shown = await reveal(path).catch(() => false);

    if (!shown) {
        useToasts.getState().show({ kind: 'error', title: i18next.t('shell:capture.notice.showFailed') });
    }
}

/* One toast from the start of a `host.busy` to its outcome, which `say` puts in the person's language. */
export function openBusyToast(title: string, say: (text: PublicClient.Text) => string): OpenBusyToast {
    const id = useToasts.getState().show({ kind: 'progress', title });
    let settled = false;

    // Shown again under its id rather than updated, so a person who closed the progress still hears how it ended.
    const settle = (outcome: Omit<ToastInput<Toast>, 'id'>): void => {
        if (!settled) {
            settled = true;
            useToasts.getState().show({ ...outcome, id });
        }
    };

    return {
        handle: {
            done: (text) => settle({ kind: 'success', title: say(text) }),
            fail: (text) => settle({ kind: 'error', title: say(text) })
        },
        saved: (path) => {
            const shell = desktop();
            const reveal = shell?.saveFileStream?.reveal;

            settle({
                kind: 'success',
                title: i18next.t('shell:extensions.saved', { name: basenameOf(path) }),
                // The file is on this computer, so its file manager is the one of the desktop app, not of the project's machine.
                ...(reveal === undefined
                    ? {}
                    : {
                          action: {
                              label: i18next.t('shell:extensions.showIn', { app: fileManagerName(shell?.platform ?? null) }),
                              run: () => void showInFileManager(reveal, path)
                          }
                      })
            });
        },
        close: () => {
            if (!settled) {
                settled = true;
                useToasts.getState().dismiss(id);
            }
        }
    };
}
