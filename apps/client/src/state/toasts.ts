import { createToastStore, LONG_MS, messageOf, type Toast as UiToast } from '@adecore/ui';

export interface Toast extends UiToast {
    /* Everything the command wrote, behind the copy button of a failure. */
    output?: string;
}

/* The one place the app says how something went. A git action keeps one toast from progress to its end, so a push never shows two cards. */
export const useToasts = createToastStore<Toast>({
    // Nowhere else keeps the output, so a failure that carries it stays long enough to copy it.
    lifetimeOf: (toast) => (toast.kind === 'error' && toast.output !== undefined && toast.output !== '' ? LONG_MS : undefined)
});

/* A failure as a toast, for a button that has nowhere else to say it. */
export function toastFailure(title: string, error: unknown): void {
    useToasts.getState().show({ kind: 'error', title, description: messageOf(error) });
}
