/*
 * The own column is drawn into one element that moves between the sidebar and the pager. Drawn in each place
 * anew, an answer a person is typing there would be gone once the window grows or shrinks.
 */
export function createOwnHost(): HTMLElement {
    const host = document.createElement('div');
    host.className = 'min-w-0';

    return host;
}
