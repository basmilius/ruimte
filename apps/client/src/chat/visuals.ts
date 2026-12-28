import type { VisualHost } from '@adecore/agents-react';
import { VISUAL_HOST_PATH } from '@ruimte/csp';

/*
 * Where a thread draws the pages agents publish: the sandbox host page on the page's own origin, which
 * every server of the client answers under that page's policy. `open` takes a link a person follows in one.
 */
export function visualHostFor(origin: string, open: (url: string) => void): VisualHost {
    return {
        frameUrl: new URL(VISUAL_HOST_PATH, origin).href,
        openLink: (url) => {
            // An agent's page asked for it, and anything but the web (a `javascript:` URL) would run on the app's origin.
            if (/^https?:\/\//i.test(url)) {
                open(url);
            }
        }
    };
}
