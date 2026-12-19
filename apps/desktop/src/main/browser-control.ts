import { CONTROL_TIMEOUT_MS, openGuestControl, type ControlData, type PageControl } from '@ruimte/browser-control';
import type { BrowserControlBinding, BrowserControlCommand } from '@ruimte/contracts';
import type { BrowserRouteBinding } from '@ruimte/desktop-bridge';
import {
    parseBrowserControlAttachment,
    parseBrowserControlBinding,
    parseBrowserControlFromDesktop,
    parseBrowserControlPorts,
    parseBrowserControlToDesktop,
    sameBrowserControlBinding,
    type BrowserControlFromDesktop
} from '@ruimte/desktop-bridge/browser-control';
import { attachGuestDebugger } from '../browser-control-debugger';
import { browserDestinationAllowed, controlDestinationAllowed } from '../browser-route-policy';
import type { DesktopIpc } from './ipc';

const HOLDER_LEASE_MS = 6_000;

type Attachment = ReturnType<typeof attachGuestDebugger>;
type Retired = { binding: BrowserControlBinding; failedGuest?: Electron.WebContents };

interface Session {
    host: Electron.WebContents;
    frame: Electron.WebFrameMain;
    guest: Electron.WebContents;
    binding: BrowserControlBinding;
    route: BrowserRouteBinding;
    reserved: readonly number[];
    seq: number;
    eventSeq: number;
    expires: number;
    ready: boolean;
    clean?: boolean;
    closing: boolean;
    pending?: BrowserControlCommand;
    native?: Attachment;
    page?: PageControl;
    timer?: ReturnType<typeof setTimeout>;
    close(notify?: boolean): void;
}

interface Options {
    routeFor(host: Electron.WebContents, guest: Electron.WebContents): BrowserRouteBinding | undefined;
    isInspecting(guest: Electron.WebContents): boolean;
    reservedPort: number;
    guestFromId(id: number): Electron.WebContents | undefined;
}

function allowed(session: Session, url: string): boolean {
    return browserDestinationAllowed(session.route, url) && controlDestinationAllowed(url, session.reserved);
}

function loadedDestinationsAllowed(session: Session): boolean {
    return allowed(session, session.guest.getURL()) && session.guest.mainFrame.framesInSubtree.every((frame) => allowed(session, frame.url));
}

export function installBrowserControl(ipc: DesktopIpc, options: Options) {
    const sessions = new Map<Electron.WebContents, Session>();
    const retired = new WeakMap<Electron.WebFrameMain, Map<string, Retired>>();
    const failed = new WeakSet<Electron.WebContents>();

    function frameOf(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): Electron.WebFrameMain | null {
        const { sender, senderFrame } = event;
        return !sender.isDestroyed() && senderFrame === sender.mainFrame ? senderFrame : null;
    }

    function find(frame: Electron.WebFrameMain, binding: BrowserControlBinding): Session | undefined {
        return [...sessions.values()].find((session) => session.frame === frame && sameBrowserControlBinding(session.binding, binding));
    }

    function current(session: Session): boolean {
        const { guest, host, frame } = session;
        return (
            !session.closing &&
            sessions.get(guest) === session &&
            !host.isDestroyed() &&
            host.mainFrame === frame &&
            options.routeFor(host, guest) === session.route &&
            !options.isInspecting(guest) &&
            Date.now() < session.expires &&
            loadedDestinationsAllowed(session)
        );
    }

    function deliver(session: Session, message: BrowserControlFromDesktop): boolean {
        const valid = parseBrowserControlFromDesktop(message);
        if (!valid || session.host.isDestroyed() || session.host.mainFrame !== session.frame) {
            return false;
        }
        session.host.send('browser-control:message', valid);
        return true;
    }

    function refresh(session: Session): void {
        clearTimeout(session.timer);
        session.expires = Date.now() + HOLDER_LEASE_MS;
        session.timer = setTimeout(session.close, HOLDER_LEASE_MS);
    }

    async function run(session: Session, command: BrowserControlCommand): Promise<void> {
        const { binding, seq, requestId, method, params, deadline } = command;
        const error = { code: -32000, message: 'Browser control command failed' };
        const outcome = await session.page!.run(method, params, deadline).then(
            (result) => ({ result }),
            () => ({ error })
        );
        if (session.pending !== command) {
            return;
        }
        delete session.pending;
        if (!current(session) || Date.now() >= deadline) {
            session.close();
            return;
        }
        if (!deliver(session, { kind: 'reply', message: { binding, seq, requestId, ...outcome } })) {
            deliver(session, { kind: 'reply', message: { binding, seq, requestId, error } });
        }
    }

    ipc.handle('browser-control:attach', async (event, value: unknown) => {
        const frame = frameOf(event);
        const attachment = parseBrowserControlAttachment(value);
        if (!frame || !attachment) {
            return false;
        }
        const { binding, seq, reservedPorts, webContentsId } = attachment;
        const candidate = options.guestFromId(webContentsId);
        const host = event.sender;
        const route = candidate && options.routeFor(host, candidate);
        if (
            !candidate ||
            !route ||
            binding.route !== 'local' ||
            route.endpointId !== binding.route ||
            !route.localMachineId ||
            (route.owner !== undefined && route.owner !== route.localMachineId) ||
            !reservedPorts.includes(options.reservedPort) ||
            candidate.isLoadingMainFrame() ||
            failed.has(candidate) ||
            sessions.has(candidate) ||
            retired.get(frame)?.has(binding.generation) ||
            [...sessions.values()].some(
                (session) =>
                    session.binding.generation === binding.generation ||
                    session.binding.pageId === binding.pageId ||
                    (session.binding.target.projectId === binding.target.projectId &&
                        session.binding.target.kind === binding.target.kind &&
                        session.binding.target.id === binding.target.id)
            )
        ) {
            return false;
        }
        const guest = candidate;
        const ownerFrame = frame;
        let notifyOnClose = true;
        let restoreBackgroundThrottling = false;
        let onEvent: Parameters<Parameters<typeof openGuestControl>[0]['listen']>[0] | undefined;
        let onLost: (() => void) | undefined;

        function finish(clean: boolean): void {
            session.closing = true;
            session.clean = clean;
            delete session.pending;
            clearTimeout(session.timer);
            if (restoreBackgroundThrottling && !guest.isDestroyed()) {
                guest.backgroundThrottling = true;
            }
            host.off('did-start-navigation', hostNavigation);
            host.off('render-process-gone', lost);
            host.off('destroyed', lost);
            guest.off('render-process-gone', lost);
            sessions.delete(guest);
            if (!clean) {
                failed.add(guest);
            }
            let previous = retired.get(ownerFrame);
            if (!previous) {
                previous = new Map();
                retired.set(ownerFrame, previous);
            }
            previous.set(binding.generation, clean ? { binding } : { binding, failedGuest: guest });
            if (notifyOnClose || !clean) {
                deliver(session, { kind: 'close', message: { binding, seq: session.seq } });
            }
        }

        function close(notify = true): void {
            if (session.closing) {
                return;
            }
            session.closing = true;
            notifyOnClose = notify;
            if (session.page) {
                session.page.close();
                return;
            }
            let clean = true;
            try {
                session.native?.close();
            } catch {
                clean = false;
            }
            finish(clean);
        }

        function lost(): void {
            close();
        }

        function hostNavigation(details: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>): void {
            if (details.isMainFrame && !details.isSameDocument) {
                close();
            }
        }

        const session: Session = {
            host,
            frame,
            guest,
            binding,
            route,
            seq,
            reserved: reservedPorts,
            eventSeq: 0,
            ready: false,
            closing: false,
            expires: 0,
            close
        };
        if (!loadedDestinationsAllowed(session) || options.isInspecting(guest)) {
            return false;
        }
        sessions.set(guest, session);
        refresh(session);
        host.on('did-start-navigation', hostNavigation);
        host.on('render-process-gone', lost);
        host.on('destroyed', lost);
        guest.on('render-process-gone', lost);

        function checkExecution(): void {
            if (!current(session) || !session.pending || Date.now() >= session.pending.deadline) {
                session.close();
                throw new Error('Browser control is unavailable');
            }
        }

        try {
            const native = attachGuestDebugger(guest, {
                isInspecting: () => options.isInspecting(guest),
                onMessage: (method, params, id) => onEvent?.(method, params, id),
                onClose: () => {
                    if (!session.closing) {
                        if (onLost) {
                            onLost();
                        } else {
                            close();
                        }
                    }
                }
            });
            session.native = native;
            // Keep the chooser sealed for the lifetime of this debugger attachment.
            await native.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true, cancel: true });
            if (!current(session)) {
                close(false);
                return false;
            }
            // Playwright compares animation frames before clicking, even when the host window is hidden.
            if (guest.backgroundThrottling) {
                restoreBackgroundThrottling = true;
                guest.backgroundThrottling = false;
            }
            session.page = openGuestControl(
                {
                    async sendCommand(method, params) {
                        checkExecution();
                        if (method === 'Page.navigateToHistoryEntry') {
                            // Chromium's entry identifiers are independent of Electron's history indexes.
                            const history = (await native.sendCommand('Page.getNavigationHistory')) as { entries: { id: number; url: string }[] };
                            checkExecution();
                            if (!history.entries.some((entry) => entry.id === params.entryId && allowed(session, entry.url))) {
                                throw new Error('Browser control destination is unavailable');
                            }
                        }
                        return native.sendCommand(method, params);
                    },
                    insertText(text) {
                        checkExecution();
                        return guest.insertText(text);
                    },
                    allowNavigation(method, params: ControlData) {
                        if (method === 'Page.navigate') {
                            return typeof params.url === 'string' && allowed(session, params.url);
                        }
                        return method !== 'Page.reload' || allowed(session, guest.getURL());
                    },
                    listen(emit, detached) {
                        onEvent = emit;
                        onLost = detached;
                        return () => {
                            onEvent = undefined;
                            onLost = undefined;
                        };
                    },
                    detach: () => native.close()
                },
                ({ method, params }) => {
                    if (current(session)) {
                        deliver(session, { kind: 'event', message: { binding, seq: ++session.eventSeq, method, params } });
                    }
                },
                finish
            );
            session.ready = true;
            return true;
        } catch {
            close(false);
            return false;
        }
    });

    ipc.handle('browser-control:update-ports', (event, value: unknown) => {
        const frame = frameOf(event);
        const ports = parseBrowserControlPorts(value);
        const session = frame && ports && find(frame, ports.binding);
        if (!ports || !session || !session.ready || ports.seq <= session.seq) {
            return false;
        }
        session.seq = ports.seq;
        session.reserved = ports.reservedPorts.includes(options.reservedPort) ? ports.reservedPorts : [];
        if (!current(session) || !session.reserved.length) {
            session.close();
            return false;
        }
        refresh(session);
        return true;
    });

    ipc.handle('browser-control:stop', (event, value: unknown) => {
        const frame = frameOf(event);
        const binding = parseBrowserControlBinding(value);
        if (!frame || !binding) {
            return false;
        }
        const active = find(frame, binding);
        if (active) {
            active.close(false);
            return active.clean === true;
        }
        const previous = retired.get(frame)?.get(binding.generation);
        if (!previous) {
            return true;
        }
        if (!sameBrowserControlBinding(previous.binding, binding)) {
            return false;
        }
        const guest = previous.failedGuest;
        if (guest) {
            if (!guest.isDestroyed() && guest.debugger.isAttached()) {
                return false;
            }
            failed.delete(guest);
            delete previous.failedGuest;
        }
        return true;
    });

    ipc.on('browser-control:send', (event, value: unknown) => {
        const frame = frameOf(event);
        const parsed = parseBrowserControlToDesktop(value);
        const session = frame && parsed && find(frame, parsed.message.binding);
        if (!session || !parsed) {
            return;
        }
        if (parsed.kind === 'close' && parsed.message.seq === 0) {
            session.close(false);
            if (session.clean) {
                deliver(session, { kind: 'closed', message: parsed.message });
            }
        } else if (parsed.kind === 'command') {
            const command = parsed.message;
            if (command.seq <= session.seq) {
                return;
            }
            if (
                !session.ready ||
                session.pending ||
                !current(session) ||
                command.deadline <= Date.now() ||
                command.deadline > Date.now() + CONTROL_TIMEOUT_MS
            ) {
                session.close();
                return;
            }
            session.seq = command.seq;
            session.pending = command;
            void run(session, command);
        }
    });

    return {
        closeGuest: (guest: Electron.WebContents) => sessions.get(guest)?.close(),
        policy(guest: Electron.WebContents) {
            const session = sessions.get(guest);
            if (failed.has(guest)) {
                return { reserved: undefined };
            }
            return session && { reserved: Date.now() < session.expires && session.reserved.length ? session.reserved : undefined };
        }
    };
}
