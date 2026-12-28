import {
    BROWSER_LOAD_TIMEOUT_MS,
    BROWSER_START_TIMEOUT_MS,
    type BrowserControlTarget,
    type BrowserDriveEvent,
    type BrowserDriveResult,
    type BrowserPageState,
    type PageErrors
} from '@ruimte/contracts';
import { base64Of } from '@/base64';
import { pageSnapshots } from '@/browser/page-snapshots';
import { readPageErrors, usePageErrors } from '@/clients/browser/page-errors';
import { browserRegistry, useBrowser, type BrowserState } from '@/clients/browser/registry';
import { desktop } from '@/desktop/bridge';
import { useDocument } from '@/state/document';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { endpointKey, isOfEndpoint, splitKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { nodesOfView, subscribeViewNodes } from '@/state/view-nodes';
import type { Transport } from '@/transport-api/transport';
import { fireAndForget, orNull } from '@/transport-api/transport';
import { machineAnswers } from '@/transport/features';
import { watchPool } from '@/transport/pool-watch';
import { controlBridge, relayPageControl } from './page-control-transport';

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
async function answer(endpointId: string, event: BrowserDriveEvent, current: () => boolean): Promise<BrowserDriveResult> {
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
        const image = await pageSnapshots.photograph(key, current);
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
interface ControlPageAccess {
    pageId: string;
    route: string;
    stop(): void;
}

interface HeldControlPage {
    access: ControlPageAccess;
    target: BrowserControlTarget;
    partition: string;
    ready: boolean;
    pending: boolean;
    current(): boolean;
    relay: ReturnType<typeof relayPageControl>;
}

const controlPages = new Map<string, HeldControlPage>();
const controlPageListeners = new Set<() => void>();

export function subscribeControlPages(listener: () => void): () => void {
    controlPageListeners.add(listener);
    return () => {
        controlPageListeners.delete(listener);
    };
}

function publishControlPages(): void {
    for (const listener of controlPageListeners) {
        listener();
    }
}

export function getControlPage(browserId: string): ControlPageAccess | undefined {
    const page = controlPages.get(endpointKey(LOCAL_ENDPOINT_ID, browserId));
    if (page?.ready && page.current()) {
        return page.access;
    }
    return undefined;
}

function targetOf(endpointId: string, browserId: string): BrowserControlTarget | undefined {
    const { current, currentEndpointId, switching } = useProject.getState();
    if (switching || !current || currentEndpointId !== endpointId) {
        return;
    }
    const matches: BrowserControlTarget[] = [];
    for (const view of useDocument.getState().views) {
        if (view.kind === 'browser' && view.id === browserId) {
            matches.push({ projectId: current.projectId, kind: 'view', id: browserId });
        }
        if (view.kind === 'canvas' && !view.hidden) {
            const node = nodesOfView(view).find((candidate) => candidate.id === browserId);
            if (node?.kind === 'browser') {
                matches.push({ projectId: current.projectId, kind: 'node', id: browserId });
            }
        }
    }
    return matches.length === 1 ? matches[0] : undefined;
}

export function startPageHolds(): () => void {
    return watchPool((link: Transport, endpointId: string) => {
        const told = new Map<string, { row: BrowserState; pageErrors: PageErrors | undefined }>();
        const held = new Map<string, HeldControlPage>();
        const shell = desktop();
        const bridge = endpointId === LOCAL_ENDPOINT_ID && shell?.bindBrowserRoute && shell.onBrowserRouteBlocked ? controlBridge(shell) : null;
        const supportsControl = (): boolean => machineAnswers(link.connection, 'browser.controlSet');

        function drop(key: string): void {
            const page = held.get(key);
            if (page) {
                held.delete(key);
                page.relay.dispose();
                if (controlPages.delete(key)) {
                    publishControlPages();
                }
            }
        }

        function reset(): void {
            for (const key of held.keys()) {
                drop(key);
            }
            told.clear();
        }

        function report(refresh = false): void {
            if (link.status !== 'open') {
                return;
            }
            const rows = useBrowser.getState().byKey;
            const errorsByKey = usePageErrors.getState().byKey;
            for (const [key, row] of Object.entries(rows)) {
                if (!isOfEndpoint(key, endpointId) || !browserRegistry.has(key)) {
                    continue;
                }
                const { id } = splitKey(key);
                const previous = held.get(key);
                if (previous && !previous.current()) {
                    drop(key);
                    told.delete(key);
                    void fireAndForget('browser.release', link.request('browser.release', { browserId: id }));
                }
                let page = held.get(key);
                if (!page && bridge && supportsControl()) {
                    const target = targetOf(endpointId, id);
                    const guest = browserRegistry.controlGuest(key);
                    if (target && guest) {
                        const identity = { version: 1, target, pageId: crypto.randomUUID(), route: 'local', partition: guest.partition } as const;
                        const current = (): boolean => {
                            const actual = browserRegistry.controlGuest(key);
                            const scope = targetOf(endpointId, id);
                            return (
                                link.status === 'open' &&
                                actual?.element === guest.element &&
                                actual.webContentsId === guest.webContentsId &&
                                scope?.kind === target.kind &&
                                scope.projectId === target.projectId
                            );
                        };
                        const relay = relayPageControl(link, bridge, { identity, webContentsId: guest.webContentsId, current });
                        page = {
                            access: { pageId: identity.pageId, route: identity.route, stop: relay.stop },
                            target,
                            partition: guest.partition,
                            current,
                            ready: false,
                            pending: false,
                            relay
                        };
                        held.set(key, page);
                    }
                }
                const pageErrors = errorsByKey[key];
                const last = told.get(key);
                if (page?.pending || (last?.row === row && last.pageErrors === pageErrors && previous === page && !(refresh && page))) {
                    continue;
                }
                told.set(key, { row, pageErrors });
                const state = pageStateOf(id, row, pageErrors);
                if (!page) {
                    void fireAndForget('browser.hold', link.request('browser.hold', { state }));
                    continue;
                }
                const candidate = page;
                candidate.pending = true;
                const {
                    target,
                    partition,
                    access: { pageId, route }
                } = page;
                void orNull('browser.hold', link.request('browser.hold', { state, control: { version: 1, target, pageId, route, partition } })).then(
                    (response) => {
                        candidate.pending = false;
                        if (held.get(key) !== candidate || !candidate.current()) {
                            return;
                        }
                        if (!response) {
                            if (controlPages.delete(key)) {
                                candidate.ready = false;
                                publishControlPages();
                            }
                            return;
                        }
                        if (!candidate.ready) {
                            candidate.ready = true;
                            controlPages.set(key, candidate);
                            publishControlPages();
                        }
                        if (useBrowser.getState().byKey[key] !== row || usePageErrors.getState().byKey[key] !== pageErrors) {
                            report();
                        }
                    }
                );
            }
            for (const key of told.keys()) {
                if (rows[key] === undefined || !browserRegistry.has(key)) {
                    drop(key);
                    told.delete(key);
                    void fireAndForget('browser.release', link.request('browser.release', { browserId: splitKey(key).id }));
                }
            }
        }

        const refresh = bridge ? setInterval(() => report(true), 2_000) : undefined;
        return {
            onOpen: () => report(),
            subscriptions: [
                () => {
                    clearInterval(refresh);
                    // Closing a workspace can leave this window's machine connection open.
                    if (link.status === 'open') {
                        for (const key of told.keys()) {
                            void fireAndForget('browser.release', link.request('browser.release', { browserId: splitKey(key).id }));
                        }
                    }
                    reset();
                },
                link.subscribeStatus((status) => {
                    if (status !== 'open') {
                        reset();
                    }
                }),
                useBrowser.subscribe(() => report()),
                usePageErrors.subscribe(() => report()),
                useProject.subscribe(() => report()),
                subscribeViewNodes(() => report()),
                link.on('browser.drive', (payload) => {
                    const key = endpointKey(endpointId, payload.browserId);
                    const page = held.get(key);
                    const allowed = (): boolean =>
                        link.status === 'open' && (supportsControl() ? page !== undefined && held.get(key) === page && page.relay.allows(payload.askId) : true);
                    if (allowed()) {
                        void answer(endpointId, payload, allowed).then(async (result) => {
                            if (allowed()) {
                                await fireAndForget('browser.driveResult', link.request('browser.driveResult', result));
                            }
                        });
                    }
                })
            ]
        };
    });
}
