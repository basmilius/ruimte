import { afterEach, beforeEach } from 'bun:test';
import { registerCell } from '@/layout/cell-rects';
import { useDocument } from '@/state/document';

/* A box that contains what was put in it, and hears focusin the way an element does. */
export class FakeBox extends EventTarget {
    readonly children = new Set<unknown>();

    contains(node: unknown): boolean {
        return node === this || this.children.has(node);
    }
}

interface FocusPage {
    /* What has the keyboard. */
    active: unknown;

    /* Puts `surface` in `cell`, the cell of the view `view`, and registers it until the test ends. */
    mount(cell: FakeBox, surface: FakeBox, register: (surface: HTMLElement) => () => void): void;
}

/* A page without a DOM that only knows what has the keyboard, around every test of the `describe` that calls it. The active view is `view`. */
export function focusPage(): FocusPage {
    const globals = globalThis as { document?: unknown };
    const previous = globals.document;
    const cleanups: (() => void)[] = [];

    const page: FocusPage = {
        active: null,
        mount(cell, surface, register) {
            cell.children.add(surface);
            registerCell('view', cell as unknown as HTMLElement);
            cleanups.push(() => registerCell('view', null));
            cleanups.push(register(surface as unknown as HTMLElement));
        }
    };

    beforeEach(() => {
        page.active = null;
        globals.document = {
            get activeElement() {
                return page.active;
            }
        };
        useDocument.setState({ activeViewId: 'view' });
    });

    afterEach(() => {
        cleanups.splice(0).forEach((cleanup) => cleanup());
        globals.document = previous;
        useDocument.setState({ activeViewId: null });
    });

    return page;
}
