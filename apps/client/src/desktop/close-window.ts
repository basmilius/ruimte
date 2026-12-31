import { desktop } from '@/desktop/bridge';

/* The one way a page closes its own window. The shell then asks the page first, as for every other close. */
export function closeWindow(): void {
    const close = desktop()?.closeWindow;

    if (close === undefined) {
        window.close();
    } else {
        close();
    }
}
