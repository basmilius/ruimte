import { join } from 'node:path';
import {
    CONTROLS_COLORS,
    CONTROLS_HEIGHT,
    CONTROLS_STATE_CHANNEL,
    CONTROLS_STOP_CHANNEL,
    CONTROLS_WIDTH,
    controlsPageHtml,
    controlsWords,
    parseControlsState
} from '../capture-controls-page';
import { electron } from '../electron';
import type { DesktopIpc } from './ipc';

const { app, BrowserWindow, nativeTheme, screen, session } = electron;

/* In memory and of its own, so the controls' page shares nothing with the app or a guest and keeps nothing on disk. */
const CONTROLS_PARTITION = 'ruimte-capture-controls';

const DATA_PAGE = 'data:text/html;charset=utf-8,';

interface CaptureControlsOptions {
    /* Where the built preloads are (`dist`). */
    here: string;

    language(): string | undefined;
}

interface CaptureControls {
    /* The window that recorded navigated or closed: its controls go with it. */
    drop(windowId: number): void;
}

/* Nothing loads in the controls but their own page, and they may do nothing a page could ask for. */
function sealControlsSession(): Electron.Session {
    const own = session.fromPartition(CONTROLS_PARTITION);
    own.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    own.setPermissionCheckHandler(() => false);
    own.setDevicePermissionHandler(() => false);
    own.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith(DATA_PAGE) }));

    return own;
}

/*
 * The small window over everything that shows a running recording and stops it, one per window that
 * records. It is a window of its own, so a recording of the window never shows it. Its page talks to the
 * shell only over its own `webContents.ipc`, so it reaches none of the app's channels, and a stop goes to
 * the window that recorded.
 */
export function installCaptureControls(ipc: DesktopIpc, options: CaptureControlsOptions): CaptureControls {
    let sealed: Electron.Session | null = null;
    const open = new Map<number, Electron.BrowserWindow>();

    const close = (windowId: number): void => {
        const controls = open.get(windowId);
        open.delete(windowId);

        if (controls !== undefined && !controls.isDestroyed()) {
            controls.close();
        }
    };

    const create = (owner: Electron.BrowserWindow): Electron.BrowserWindow => {
        sealed ??= sealControlsSession();
        const words = controlsWords(options.language());
        const area = screen.getDisplayMatching(owner.getBounds()).workArea;

        const controls = new BrowserWindow({
            width: CONTROLS_WIDTH,
            height: CONTROLS_HEIGHT,
            x: Math.round(area.x + (area.width - CONTROLS_WIDTH) / 2),
            y: area.y + 12,
            show: false,
            frame: false,
            resizable: false,
            minimizable: false,
            maximizable: false,
            fullscreenable: false,
            skipTaskbar: true,
            alwaysOnTop: true,
            // A panel floats over full screen apps, and a press on it never brings Ruimte, and its Space, to the front.
            ...(process.platform === 'darwin' ? { type: 'panel', focusable: false } : {}),
            // The first click on the controls of an app in the back stops the recording, not only focuses the window.
            acceptFirstMouse: true,
            backgroundColor: CONTROLS_COLORS[nativeTheme.shouldUseDarkColors ? 'dark' : 'light']['surface-raised'],
            title: words.title,
            webPreferences: {
                preload: join(options.here, 'capture-controls.cjs'),
                session: sealed,
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: true,
                spellcheck: false,
                devTools: !app.isPackaged
            }
        });

        controls.setAlwaysOnTop(true, 'floating');
        // Without the skip macOS hides the app for a moment to change its process type, and may leave the person on another Space.
        controls.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
        const contents = controls.webContents;
        contents.on('will-navigate', (event) => event.preventDefault());
        contents.on('will-attach-webview', (event) => event.preventDefault());
        contents.setWindowOpenHandler(() => ({ action: 'deny' }));

        contents.ipc.on(CONTROLS_STOP_CHANNEL, () => {
            if (!owner.isDestroyed()) {
                owner.webContents.send('capture-controls:stop');
            }
        });

        controls.once('ready-to-show', () => controls.showInactive());
        const ownerId = owner.id;
        const onOwnerClosed = (): void => close(ownerId);

        controls.on('closed', () => {
            if (open.get(ownerId) === controls) {
                open.delete(ownerId);
            }

            // A window records many clips in a day; each set of controls lets go of the window it hung on.
            if (!owner.isDestroyed()) {
                owner.removeListener('closed', onOwnerClosed);
            }
        });

        void contents.loadURL(DATA_PAGE + encodeURIComponent(controlsPageHtml(words))).catch(() => undefined);
        owner.once('closed', onOwnerClosed);
        open.set(owner.id, controls);

        return controls;
    };

    ipc.on('capture-controls:show', (event, value: unknown) => {
        const window = ipc.senderWindow(event);

        if (window === null || window.webContents !== event.sender || event.senderFrame !== event.sender.mainFrame) {
            return;
        }

        const state = value === null ? null : parseControlsState(value);

        if (state === null) {
            close(window.id);

            return;
        }

        const controls = open.get(window.id) ?? create(window);
        const contents = controls.webContents;

        if (contents.isLoading()) {
            contents.once('did-finish-load', () => contents.send(CONTROLS_STATE_CHANNEL, state));
        } else {
            contents.send(CONTROLS_STATE_CHANNEL, state);
        }
    });

    return { drop: close };
}
