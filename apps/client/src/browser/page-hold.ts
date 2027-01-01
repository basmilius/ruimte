import {
    BROWSER_LOAD_TIMEOUT_MS,
    BROWSER_START_TIMEOUT_MS,
    type BrowserDriveEvent,
    type BrowserDriveResult,
    type BrowserPageState,
    type PageErrors
} from '@ruimte/contracts';
import { base64Of } from '@ruimte/contracts/base64';
import { pageSnapshots } from '@/browser/page-snapshots';
import { readPageErrors, usePageErrors } from '@/clients/browser/page-errors';
import { browserRegistry, useBrowser, type BrowserState } from '@/clients/browser/registry';
import { endpointKey, isOfEndpoint, splitKey } from '@/state/keys';
import type { Transport } from '@/transport-api/transport';
import { fireAndForget } from '@/transport-api/transport';
import { watchPool } from '@/transport/pool-watch';

/* What an agent reads while a page waits for a name and password, which only the person at this client can give. */
const WAITS_FOR_SIGN_IN = 'The page asks for a user name and password, and only the person can fill those in';

/* What the daemon is told about a page this client holds; the icon and the stream are the client's own. */
export function pageStateOf(browserId: string, row: BrowserState, pageErrors?: PageErrors): BrowserPageState {
    return {
        browserId,
        url: row.url,
        title: row.title,
        loading: row.loading,
        canGoBack: row.canGoBack,
        canGoForward: row.canGoForward,
        error: row.signIn !== null ? WAITS_FOR_SIGN_IN : row.error === null ? row.streamError : `${row.error.description} (${row.error.code})`,
        ...(pageErrors === undefined ? {} : { pageErrors: { since: pageErrors.since, errors: pageErrors.errors, warnings: pageErrors.warnings } })
    };
}

/* Resolves once the page stopped loading, or once it is clear that nothing started loading at all. */
function settled(key: string): Promise<void> {
    return new Promise((resolve) => {
        const timers: ReturnType<typeof setTimeout>[] = [];
        let started = useBrowser.getState().byKey[key]?.loading === true;
        let off = (): void => undefined;
        const done = (): void => {
            for (const timer of timers) {
                clearTimeout(timer);
            }
            off();
            resolve();
        };
        off = useBrowser.subscribe((state) => {
            const row = state.byKey[key];
            // A page that waits for the person comes to rest only when they answer.
            if (!row || row.signIn !== null) {
                done();
                return;
            }
            if (row.loading) {
                started = true;
            } else if (started) {
                done();
            }
        });
        timers.push(
            setTimeout(() => {
                if (!started) {
                    done();
                }
            }, BROWSER_START_TIMEOUT_MS),
            setTimeout(done, BROWSER_LOAD_TIMEOUT_MS)
        );
    });
}

/* One ask from an agent, carried out on the page this client holds under that node. */
async function answer(endpointId: string, event: BrowserDriveEvent): Promise<BrowserDriveResult> {
    const key = endpointKey(endpointId, event.browserId);
    if (!browserRegistry.has(key)) {
        return { askId: event.askId, error: 'This client no longer has that page open' };
    }
    const state = (): BrowserPageState | undefined => {
        const row = useBrowser.getState().byKey[key];
        return row === undefined ? undefined : pageStateOf(event.browserId, row, readPageErrors(key));
    };
    const action = event.action;
    if (action.kind === 'shot') {
        // A page past the render distance is hidden, and only drawn again for a moment can it be photographed.
        const image = await pageSnapshots.photograph(key);
        return image === null
            ? { askId: event.askId, state: state(), error: 'This client could not photograph the page' }
            : { askId: event.askId, state: state(), image: base64Of(image) };
    }
    if (action.kind === 'text') {
        const text = await browserRegistry.text(key);
        const pageErrors = readPageErrors(key);
        const answered = { askId: event.askId, state: state(), ...(pageErrors === undefined ? {} : { pageErrors }) };
        return text === null ? { ...answered, error: 'This client could not read the text of the page' } : { ...answered, text };
    }
    if ((action.kind === 'back' || action.kind === 'forward' || action.kind === 'reload' || action.kind === 'stop') && !browserRegistry.attached(key)) {
        return { askId: event.askId, state: state(), error: 'The page has not finished opening yet' };
    }
    if (action.kind === 'go') {
        browserRegistry.navigate(key, action.url);
    } else if (action.kind === 'back') {
        browserRegistry.back(key);
    } else if (action.kind === 'forward') {
        browserRegistry.forward(key);
    } else if (action.kind === 'reload') {
        browserRegistry.reload(key, action.ignoreCache === true);
    } else if (action.kind === 'stop') {
        browserRegistry.stop(key);
    }
    /* Stopping and asking where a page stands are done the moment they are said; the rest is only
       answered once the page came to rest, so the agent reads the page it asked for and not the one before it. */
    if (action.kind !== 'state' && action.kind !== 'stop') {
        await settled(key);
    }
    return { askId: event.askId, state: state() };
}

/*
 * The pages this client draws itself, kept known to the machine they belong to. In the desktop shell
 * a browser node is a <webview> in this window, so the daemon has no page of its own to drive: it
 * knows one only while this client says it holds it, and reaches it by asking back over the same link.
 *
 * Nothing here opens a link; it follows the sockets a hold already brought up.
 */
export function startPageHolds(): () => void {
    return watchPool((link: Transport, endpointId: string) => {
        /* What the machine was told, per page, so a change is one message and a still page is none. */
        const told = new Map<string, { row: BrowserState; pageErrors: PageErrors | undefined }>();
        const report = (): void => {
            const rows = useBrowser.getState().byKey;
            const errorsByKey = usePageErrors.getState().byKey;
            for (const [key, row] of Object.entries(rows)) {
                const pageErrors = errorsByKey[key];
                const last = told.get(key);
                if (!isOfEndpoint(key, endpointId) || !browserRegistry.has(key) || (last?.row === row && last.pageErrors === pageErrors)) {
                    continue;
                }
                told.set(key, { row, pageErrors });
                void fireAndForget('browser.hold', link.request('browser.hold', { state: pageStateOf(splitKey(key).id, row, pageErrors) }));
            }
            for (const key of [...told.keys()]) {
                if (rows[key] === undefined || !browserRegistry.has(key)) {
                    told.delete(key);
                    void fireAndForget('browser.release', link.request('browser.release', { browserId: splitKey(key).id }));
                }
            }
        };
        return {
            // A socket that dropped took the machine's idea of these pages with it.
            onOpen: () => {
                told.clear();
                report();
            },
            subscriptions: [
                useBrowser.subscribe(report),
                usePageErrors.subscribe(report),
                link.on('browser.drive', (payload) => {
                    void answer(endpointId, payload).then((result) => fireAndForget('browser.driveResult', link.request('browser.driveResult', result)));
                })
            ]
        };
    });
}
