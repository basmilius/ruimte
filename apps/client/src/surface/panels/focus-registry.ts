import { cellElement } from '@/layout/cell-rects';
import { useDocument } from '@/state/document';

interface Entry<T> {
    value: T;
    surface: HTMLElement;
}

interface FocusRegistry<T> {
    register(value: T, surface: HTMLElement): () => void;
    /* The value whose surface holds the keyboard. The innermost wins when one surface sits inside another. */
    focused(): T | null;
    /* The value that last had the keyboard, when its surface sits in `cell`; null for a cell that never held one. */
    recentIn(cell: Element | null): T | null;
    /* What a command means: the focused value, else the recent one of the active view. The keyboard stays where it is, so a menu may ask. */
    availableForCommand(): T | null;
    /* The same value, with the keyboard back on it when the registry knows how to give it. */
    forCommand(): T | null;
    subscribe(listener: () => void): () => void;
}

/* Remembers which of several editor-bound values has the keyboard, so a command from the palette or the menu finds it. */
export function createFocusRegistry<T>(focus?: (value: T) => void): FocusRegistry<T> {
    const entries = new Set<Entry<T>>();
    const listeners = new Set<() => void>();
    let recent: Entry<T> | null = null;

    const changed = (): void => {
        for (const listener of [...listeners]) {
            listener();
        }
    };

    const focused = (): T | null => {
        const active = document.activeElement;

        if (active === null) {
            return null;
        }

        let found: Entry<T> | null = null;

        for (const entry of entries) {
            if (entry.surface.contains(active) && (found === null || found.surface.contains(entry.surface))) {
                found = entry;
            }
        }

        return found?.value ?? null;
    };

    const recentIn = (cell: Element | null): T | null => (cell !== null && recent !== null && cell.contains(recent.surface) ? recent.value : null);

    const availableForCommand = (): T | null => {
        const { activeViewId } = useDocument.getState();

        return focused() ?? (activeViewId === null ? null : recentIn(cellElement(activeViewId)));
    };

    return {
        focused,
        recentIn,
        availableForCommand,
        register(value, surface) {
            const entry = { value, surface };
            const remember = (): void => {
                recent = entry;
            };

            entries.add(entry);
            surface.addEventListener('focusin', remember);
            changed();

            return () => {
                entries.delete(entry);
                surface.removeEventListener('focusin', remember);

                if (recent === entry) {
                    recent = null;
                }

                changed();
            };
        },
        forCommand() {
            const value = availableForCommand();

            if (value !== null && focused() !== value) {
                focus?.(value);
            }

            return value;
        },
        subscribe(listener) {
            listeners.add(listener);

            return () => listeners.delete(listener);
        }
    };
}
