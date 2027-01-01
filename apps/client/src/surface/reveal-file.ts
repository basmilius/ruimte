import { messageOf } from '@adecore/ui';
import i18next from 'i18next';
import { useToasts } from '@/state/toasts';
import type { Transport } from '@/transport-api/transport';

/* Shows a file or folder in the file manager of its machine, and says so when the machine cannot. */
export function revealFile(transport: Transport, path: string): void {
    void transport.request('fs.reveal', { path }).catch((error: unknown) => {
        const message = messageOf(error);

        useToasts.getState().show({ kind: 'error', title: i18next.t('panels:file.revealFailed'), description: message, output: message });
    });
}
