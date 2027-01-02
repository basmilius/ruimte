/*
 * The own column is drawn into one element that moves between the sidebar and the pager. Drawn in each place
 * anew, an answer a person is typing there would be gone once the window grows or shrinks.
 */
export function createOwnHost(): HTMLElement {
    const host = document.createElement('div');
    host.className = 'min-w-0';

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
