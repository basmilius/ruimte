/*
 * The own column is drawn into one element that moves between the sidebar and the pager, and so is the panel of Home
 * between its two places. Drawn in each place anew, an answer a person is typing there would be gone once the window
 * grows or shrinks.
 */
export function createOwnHost(className = 'min-w-0'): HTMLElement {
    const host = document.createElement('div');
    host.className = className;

    return host;
}

export const PANEL_COLUMN = 'flex min-h-0 grow flex-col';

/* What the panel is drawn into, which goes along from beside the page to over it. */
export function createPanelHost(): HTMLElement {
    const host = createOwnHost(PANEL_COLUMN);
    host.dataset.surface = 'panel';

    return host;
}

/* What had the focus in a host that is on its way to its other place, since an element that moves loses it. */
const focused = new WeakMap<HTMLElement, HTMLElement>();

export function keepFocus(host: HTMLElement): void {
    const active = document.activeElement;

    if (active instanceof HTMLElement && host.contains(active)) {
        focused.set(host, active);
    }
}

export function returnFocus(host: HTMLElement): void {
    focused.get(host)?.focus();
    focused.delete(host);
}
