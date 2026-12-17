import { createGestureGate, isExternalLink } from '@adecore/shell';
import type { CaptureGrant, CaptureTarget, EditMenuAction } from '@ruimte/desktop-bridge';
import { electron } from '../electron';
import { editFrameOf, runGuestEdit } from '../guest-edit';
import { contextMenuPayload, editableMenuTemplate, editMenuPayload, guestActionAllowed, type BrowserContextAction, type GuestKind } from '../guest-menu';
import { openInspectorWindow } from '../inspector-window';
import { isMachineSession } from '../machine-ports/sessions';
import { CaptureGrants, guestOfAsker, parseCaptureRect, parseCaptureTarget, POINTER_SAMPLE_MS, PointerTrack } from '../page-capture';
import { BROWSER_PARTITION, PREVIEW_PARTITION } from '../web-guards';
import type { DesktopIpc } from './ipc';

const { BrowserWindow, Menu, session, shell, webContents } = electron;

const LOCAL_SCHEMES = ['file:', 'data:', 'blob:', 'about:'];

interface GuestsOptions {
    windowOf(contents: Electron.WebContents): Electron.BrowserWindow | null;
    /* The window whose own page this is, or null for any other page (a guest, a preview, a window of another kind). */
    windowOfPage(contents: Electron.WebContents): Electron.BrowserWindow | null;
}

/* The shell's half of recording a window or a guest (`page-capture.ts`). */
interface PageCapture {
    /* Whether this page's window holds a grant it has not used, for Electron's permission check. */
    armed(page: Electron.WebContents | null): boolean;
    /* The answer to a window's `getDisplayMedia()`: the target of its grant, once, or nothing. */
    answer(request: Electron.DisplayMediaRequestHandlerHandlerRequest): Electron.Streams | null;
    /* The session answers `getDisplayMedia()` itself from here on (route A1); before it, a grant is a tab source id (A2). */
    useDisplayMedia(): void;
    /* A window navigated or closed. */
    drop(windowId: number): void;
}

interface Guests {
    contextMenu(contents: Electron.WebContents, params: Electron.ContextMenuParams, guest: GuestKind): void;

    /* The client's own page: a field it types in gets the menu a guest's field gets, and the client draws the rest. */
    pageContextMenu(contents: Electron.WebContents, params: Electron.ContextMenuParams): void;

    capture: PageCapture;
}

function isGuestOf(contents: Electron.WebContents, partition: string): boolean {
    return contents.getType() === 'webview' && contents.session === session.fromPartition(partition);
}

/* A page of a browser node, on the shared session or on the session of another machine's local servers. */
export function isBrowserGuest(contents: Electron.WebContents): boolean {
    return isGuestOf(contents, BROWSER_PARTITION) || isMachineGuest(contents);
}

/* A page of another machine's local servers, which never hands an address to the system browser. */
function isMachineGuest(contents: Electron.WebContents): boolean {
    return contents.getType() === 'webview' && isMachineSession(contents.session);
}

export function isPreviewGuest(contents: Electron.WebContents): boolean {
    return isGuestOf(contents, PREVIEW_PARTITION);
}

/* A previewed file may load adjacent assets, but cannot use its scripts to reach a server or, without a press of the person, the system browser. */
export function sealPreviewSession(): void {
    const preview = session.fromPartition(PREVIEW_PARTITION);
    preview.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !LOCAL_SCHEMES.some((scheme) => details.url.startsWith(scheme)) }));
    preview.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
}

/* Network links a person clicks leave the sealed preview instead of failing silently inside it. */
export function routePreviewLinks(contents: Electron.WebContents): void {
    const gesture = createGestureGate();
    contents.on('input-event', (_event, input) => gesture.saw(input.type));
    contents.on('will-navigate', (event) => {
        if (isExternalLink(event.url)) {
            event.preventDefault();
            if (gesture.consume()) {
                void shell.openExternal(event.url);
            }
        }
    });
    contents.setWindowOpenHandler(({ url }) => {
        if (isExternalLink(url) && gesture.consume()) {
            void shell.openExternal(url);
        }
        return { action: 'deny' };
    });
}

export function installGuests(ipc: DesktopIpc, options: GuestsOptions): Guests {
    const devtoolsWindows = new Map<number, Electron.BrowserWindow>();
    // The frame each guest's last right-click landed in, so copy and select all act where the person pointed.
    const menuFrames = new WeakMap<Electron.WebContents, Electron.WebFrameMain>();

    const devTools = (id: number, at?: { x: number; y: number }): void => {
        const guest = webContents.fromId(id);
        if (!guest) {
            return;
        }
        const existing = devtoolsWindows.get(id);
        if (existing && !existing.isDestroyed()) {
            existing.focus();
            if (at) {
                guest.inspectElement(at.x, at.y);
            }
            return;
        }
        const window = openInspectorWindow(guest, options.windowOf(guest), (windowOptions) => new BrowserWindow(windowOptions), at);
        window.on('closed', () => {
            devtoolsWindows.delete(id);
            if (!guest.isDestroyed()) {
                guest.closeDevTools();
            }
        });
        guest.once('destroyed', () => {
            if (!window.isDestroyed()) {
                window.close();
            }
        });
        devtoolsWindows.set(id, window);
    };

    const editableMenu = (contents: Electron.WebContents, params: Electron.ContextMenuParams, inspectable: boolean): void => {
        const template = editableMenuTemplate(params, process.platform, {
            replaceMisspelling: (word) => contents.replaceMisspelling(word),
            lookUp: () => contents.showDefinitionForSelection(),
            ...(isMachineGuest(contents) ? {} : { openExternal: (url: string) => void shell.openExternal(url) }),
            ...(inspectable ? { inspect: () => devTools(contents.id, { x: params.x, y: params.y }) } : {})
        });
        /*
         * The frame is what makes macOS append AutoFill, Writing Tools and Services; without it (navigated
         * away or dead) the menu still opens, without those rows. AutoFill reaches Apple's Passwords app only.
         */
        Menu.buildFromTemplate(template).popup({ window: options.windowOf(contents) ?? undefined, ...(params.frame ? { frame: params.frame } : {}) });
    };

    // The row picked in the client's menu over one of its own text fields, carried out on the field that has the focus there.
    ipc.on('page:edit-action', (event, action: EditMenuAction) => {
        const contents = event.sender;

        if (contents.isDestroyed() || contents.getType() !== 'window') {
            return;
        }

        switch (action.kind) {
            case 'undo':
                contents.undo();
                return;
            case 'redo':
                contents.redo();
                return;
            case 'cut':
                contents.cut();
                return;
            case 'copy':
                contents.copy();
                return;
            case 'paste':
                contents.paste();
                return;
            case 'delete':
                contents.delete();
                return;
            case 'select-all':
                contents.selectAll();
                return;
            case 'look-up':
                contents.showDefinitionForSelection();
                return;
            case 'replace-misspelling':
                contents.replaceMisspelling(action.word);
                return;
        }
    });

    // What the renderer cannot reach itself. Editing rows never get here: a guest's editable field keeps a native menu.
    ipc.on('browser:context-action', (_event, request: BrowserContextAction) => {
        const contents = webContents.fromId(request.webContentsId);
        if (!contents || contents.isDestroyed()) {
            return;
        }
        const guest = isMachineGuest(contents) ? 'machine' : isBrowserGuest(contents) ? 'browser' : isPreviewGuest(contents) ? 'preview' : null;
        if (guest === null || !guestActionAllowed(request.action, guest)) {
            return;
        }
        const payload = request.payload ?? {};
        switch (request.action) {
            case 'copy':
            case 'select-all':
                runGuestEdit(editFrameOf(menuFrames.get(contents), contents.mainFrame), request.action);
                return;
            case 'copy-image':
                contents.copyImageAt(payload.x ?? 0, payload.y ?? 0);
                return;
            case 'save-image':
                // Nothing here handles `will-download`, so Electron asks where to put the file itself.
                if (payload.url) {
                    contents.downloadURL(payload.url);
                }
                return;
            case 'inspect':
                devTools(contents.id, { x: payload.x ?? 0, y: payload.y ?? 0 });
                return;
            case 'open-external':
                if (payload.url && /^https?:\/\//.test(payload.url)) {
                    void shell.openExternal(payload.url);
                }
                return;
        }
    });

    ipc.on('devtools:guest', (_event, id: number) => devTools(id));

    // For an agent that asked what the page it drives looks like, a file preview's snapshot and a person's
    // picture of a node. Only a guest the asking window hosts; a guest's own preload has none of this.
    ipc.handle('browser:capture', async (event, id: number) => {
        const guest = webContents.fromId(id);
        const asker = { sender: event.sender, senderWindow: ipc.senderWindow(event), mainFrame: event.senderFrame === event.sender.mainFrame };

        if (!guestOfAsker(guest, asker, options.windowOf, (contents) => isBrowserGuest(contents) || isPreviewGuest(contents))) {
            return null;
        }

        return (await guest.capturePage()).toPNG();
    });

    const capture = installPageCapture(ipc, options);

    return {
        /*
         * Electron ships no menu for web content and a native one reads as another program's, so the client
         * draws it. An editable field stays native, since what the platform adds there is worth more.
         */
        contextMenu: (contents, params, guest) => {
            if (params.isEditable) {
                editableMenu(contents, params, guest === 'browser');
                return;
            }
            if (params.frame) {
                menuFrames.set(contents, params.frame);
            } else {
                menuFrames.delete(contents);
            }
            // A guest of no window of ours gets none.
            options.windowOf(contents)?.webContents.send('browser:context-menu', contextMenuPayload(contents.id, guest, params, !isMachineGuest(contents)));
        },
        pageContextMenu: (contents, params) => {
            if (!params.isEditable) {
                return;
            }

            // AutoFill hangs only off a native menu, and a click in a frame is not in the window's coordinates.
            if (params.formControlType === 'input-password' || (params.frame !== null && params.frame !== contents.mainFrame)) {
                editableMenu(contents, params, false);

                return;
            }

            contents.send('page:edit-menu', editMenuPayload(params, process.platform));
        },
        capture
    };
}

/* The window's own page asking from its main frame, or null for anything else. */
function askingWindow(ipc: DesktopIpc, event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent): Electron.BrowserWindow | null {
    const window = ipc.senderWindow(event);

    return window !== null && window.webContents === event.sender && event.senderFrame === event.sender.mainFrame ? window : null;
}

/*
 * Recording this window or a guest it hosts, and a picture of the window. A grant is taken by the
 * window's next `getDisplayMedia()` (route A1) or is a tab source id for `getUserMedia` (A2, only where
 * the session cannot answer display media itself). The pointer of a recorded guest goes to its window
 * while the grant is in use, read here because a frame of another origin inside the page reports too.
 */
function installPageCapture(ipc: DesktopIpc, options: GuestsOptions): PageCapture {
    let displayMedia = false;
    const pointers = new Map<number, () => void>();
    const watched = new WeakSet<Electron.WebContents>();

    const startPointer = (windowId: number, target: CaptureTarget): void => {
        const window = BrowserWindow.fromId(windowId);
        const guest = target.kind === 'guest' ? webContents.fromId(target.webContentsId) : undefined;
        if (!window || !guest || guest.isDestroyed()) {
            return;
        }
        const track = new PointerTrack(
            guest.id,
            (sample) => {
                if (!window.isDestroyed()) {
                    window.webContents.send('capture:pointer', sample);
                }
            },
            (run) => {
                const timer = setTimeout(run, POINTER_SAMPLE_MS);
                return () => clearTimeout(timer);
            }
        );
        const onInput = (_event: Electron.Event, input: Electron.InputEvent): void => track.input(input as Electron.MouseInputEvent);
        const onCursor = (_event: Electron.Event, type: string): void => track.cursor(type);
        guest.on('input-event', onInput);
        guest.on('cursor-changed', onCursor);
        pointers.set(windowId, () => {
            track.stop();
            if (!guest.isDestroyed()) {
                guest.off('input-event', onInput);
                guest.off('cursor-changed', onCursor);
            }
        });
    };

    const grants = new CaptureGrants({
        now: () => Date.now(),
        onUse: startPointer,
        onEnd: (windowId) => {
            pointers.get(windowId)?.();
            pointers.delete(windowId);
        }
    });

    /* The guest a window may record, checked again when the grant is taken: it may have moved or gone. */
    const recordableGuest = (window: Electron.BrowserWindow, id: number): Electron.WebContents | null => {
        const guest = webContents.fromId(id);
        const asker = { sender: window.webContents, senderWindow: window, mainFrame: true };

        return guestOfAsker(guest, asker, options.windowOf, isBrowserGuest) ? guest : null;
    };

    ipc.handle('capture:arm', (event, value: unknown): CaptureGrant | null => {
        const window = askingWindow(ipc, event);
        const target = parseCaptureTarget(value);
        if (window === null || target === null) {
            return null;
        }
        const guest = target.kind === 'guest' ? recordableGuest(window, target.webContentsId) : null;
        if (target.kind === 'guest' && guest === null) {
            return null;
        }
        if (guest !== null && !watched.has(guest)) {
            watched.add(guest);
            const guestId = guest.id;
            guest.once('destroyed', () => grants.dropGuest(guestId));
        }
        if (displayMedia) {
            return { route: 'display-media', expiresInMs: grants.arm(window.id, target) };
        }
        try {
            // A tab source id is only good for the window it was made for, so it is the grant itself.
            const sourceId = (guest ?? window.webContents).getMediaSourceId(window.webContents);
            grants.arm(window.id, target);
            grants.take(window.id);
            return { route: 'tab-source', sourceId };
        } catch {
            return null;
        }
    });

    ipc.on('capture:end', (event, value: unknown) => {
        const window = askingWindow(ipc, event);
        const target = parseCaptureTarget(value);
        if (window !== null && target !== null) {
            grants.end(window.id, target);
        }
    });

    // A picture of the window as it is drawn, guests included, or of one rectangle of it.
    ipc.handle('capture:window', async (event, value?: unknown) => {
        const window = askingWindow(ipc, event);
        const rect = value === undefined ? undefined : parseCaptureRect(value);
        if (window === null || rect === null) {
            return null;
        }
        const image = await window.webContents.capturePage(rect);

        return image.isEmpty() ? null : image.toPNG();
    });

    return {
        armed: (page) => {
            const window = page === null ? null : options.windowOfPage(page);

            return window !== null && grants.armed(window.id) !== null;
        },
        answer: (request) => {
            const frame = request.frame;
            const page = frame === null || frame.parent !== null ? undefined : webContents.fromFrame(frame);
            const window = page === undefined || page.isDestroyed() ? null : options.windowOfPage(page);
            if (!request.videoRequested || window === null || window.webContents !== page || frame !== page.mainFrame) {
                return null;
            }
            const target = grants.take(window.id);
            if (target === null) {
                return null;
            }
            if (target.kind === 'window') {
                return { video: page.mainFrame };
            }
            const guest = recordableGuest(window, target.webContentsId);
            if (guest === null) {
                grants.end(window.id, target);
                return null;
            }
            return { video: guest.mainFrame };
        },
        useDisplayMedia: () => {
            displayMedia = true;
        },
        drop: (windowId) => grants.drop(windowId)
    };
}
