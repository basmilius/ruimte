import type { KeyboardEvent } from 'react';

/*
 * The `onKeyDown` of a popup that can stand over another dialog. Every open dialog root listens for Escape on
 * the document, so without this one press would close the dialog underneath too.
 */
export function closeOnEscape(close: () => void): (event: KeyboardEvent) => void {
    return (event) => {
        if (event.key === 'Escape') {
            event.stopPropagation();
            close();
        }
    };
}
