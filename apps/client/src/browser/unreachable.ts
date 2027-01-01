import { closedPortTitle } from '@ruimte/desktop-bridge';
import type { BrowserState } from '@/clients/browser/registry';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';

/* Chromium's names for a load that found nobody to answer, which a server that starts puts right. */
const NOBODY_ANSWERED = new Map([
    [-7, 'ERR_TIMED_OUT'],
    [-100, 'ERR_CONNECTION_CLOSED'],
    [-101, 'ERR_CONNECTION_RESET'],
    [-102, 'ERR_CONNECTION_REFUSED'],
    [-104, 'ERR_CONNECTION_FAILED'],
    [-118, 'ERR_CONNECTION_TIMED_OUT'],
    [-324, 'ERR_EMPTY_RESPONSE']
]);

const NAMED = new RegExp(`\\b(${[...NOBODY_ANSWERED.values()].join('|')})\\b`);

function hostOf(url: string): string | null {
    return URL.parse(url)?.host ?? null;
}

/*
 * The address a page could not reach because no server answered there, or null. A page the machine runs has only
 * the words of the failure. A local server of another machine never fails to load: its proxy answers with a page of its own.
 */
export function unreachableAddress(endpointId: string, page: Pick<BrowserState, 'url' | 'title' | 'error' | 'streamError'> | undefined): string | null {
    if (page === undefined) {
        return null;
    }

    const { url, title, error, streamError } = page;

    if (error !== null) {
        return !error.crashed && !error.ownerRoute && NOBODY_ANSWERED.has(error.code) ? error.url : null;
    }

    if (streamError !== null) {
        return NAMED.test(streamError) ? url : null;
    }

    const host = hostOf(url);

    return endpointId !== LOCAL_ENDPOINT_ID && host !== null && title === closedPortTitle(host) ? url : null;
}
