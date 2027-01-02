import { existsSync } from 'node:fs';
import { Socket } from 'node:net';
import { join, resolve } from 'node:path';
import { createAppIpc, createPageKeys, createTheme, createWindows, type WindowOrigin, createWindowState, fileStorage, isExternalLink } from '@adecore/shell';
import { splitAuxWindowKey } from '@ruimte/desktop-bridge';
import { DEFAULT_PORT, DEV_HOST_PORT, DEV_PORT, devRuimteHome, HOST_PORT, hostRuimteHome, ruimteHome as installedRuimteHome } from '@ruimte/service/runtime';
import { answerAppRequest, answerRenderRequest, createDesktopAppScheme } from './app-scheme';
import { windowUrl } from './app-windows';
import { installBrowserRoutes } from './browser-routes';
import { askDaemonWork, clearVoiceKey, handVoiceKey } from './daemon-proof';
import { electron } from './electron';
import { LAUNCHER_PIPE_VARIABLE } from './launcher-pipe';
import { moveLegacyStorage } from './legacy-storage';
import { DAEMON_URL_ARGUMENT, LANGUAGES_ARGUMENT, LOCALE_ARGUMENT, MACHINE_ARGUMENT, SPLASH_ARGUMENT } from './machine-argument';
import { decideMachineMode, hasInstallTraces, machineModeFile, parseModeOverride } from './machine-mode';
import { installAgentActivity } from './main/activity';
import { installCaptureControls } from './main/capture-controls';
import { installCaptureHolds } from './main/capture-holds';
import { serveDevExtensionFiles } from './main/dev-extension-files';
import { installComputerUseReveal, installDialogs } from './main/dialogs';
import { ClientExtensions, installExtensions } from './main/extensions';
import { installGuestQuestions } from './main/guest-questions';
import { installGuests, isBrowserGuest, isPreviewGuest, routePreviewLinks, sealPreviewSession } from './main/guests';
import { installHost } from './main/host';
import { desktopIpc } from './main/ipc';
import { installLanguage } from './main/language';
import { installLogin } from './main/login';
import { installMachineMode } from './main/machine-mode';
import { installMachinePorts } from './main/machine-ports';
import { installMenu } from './main/menu';
import { installPageAccess } from './main/page-access';
import { installPower } from './main/power';
import { installQuickLook } from './main/quick-look';
import { installRender } from './main/render';
import { inSafeMode, installSafeMode, startsInSafeMode } from './main/safe-mode';
import { installSecrets } from './main/secrets';
import { createMachine } from './main/service';
import { installSpeech } from './main/speech';
import { sendShellReports, startTelemetry } from './main/telemetry';
import { installUpdates } from './main/updates';
import { installUsage } from './main/usage';
import { installWindowClosing } from './main/window-closing';
import { installWindows } from './main/windows';
import { createQuit } from './quit';
import { quitQuestion } from './quit-question';
import { runSmoke } from './smoke';
import { installSocketTypeOfServiceGuard } from './socket-tos-guard';
import { startApp } from './startup';
import { OPENING_WIDTH } from './view-drag';
import { allowAppPermission, appSubframeNavigation } from './web-guards';

const { app, BrowserWindow, dialog, ipcMain, nativeTheme, powerMonitor, protocol, screen, session, shell, systemPreferences, webContents } = electron;

// A checkout keeps its own port, name and profile, so it runs beside an installed Ruimte instead of
// quitting on that app's single instance lock or talking to its daemon. `RUIMTE_DEV_PROFILE` gives a second one a
// profile and a lock of its own, such as one in machine mode `none` beside the dev app.
const defaultPort = app.isPackaged ? DEFAULT_PORT : DEV_PORT;
if (!app.isPackaged) {
    app.setName('Ruimte Dev');
    app.setPath('userData', process.env.RUIMTE_DEV_PROFILE || join(app.getPath('appData'), 'Ruimte Dev'));
}
// Before the app is ready, so the crash handler watches every process from the first one on.
startTelemetry();
installSocketTypeOfServiceGuard();
// The bundler inlines __dirname as the source path; the app path is where the built files are.
const here = join(app.getAppPath(), 'dist');
const repoRoot = resolve(app.getAppPath(), '..', '..');

// In development `bun dev` already runs the daemon and Vite; the shell just opens the dev URL.
const devUrl = process.env.RUIMTE_DEV_URL ?? null;
const smoke = process.env.RUIMTE_SMOKE === '1';
const safeMode = startsInSafeMode(process.argv);
// Where the smoke run writes the top-left of the window, which is how the title bar is measured instead of guessed.
const capturePath = process.env.RUIMTE_CAPTURE ?? null;

// Whether this app runs a machine of its own; without one nothing below starts a daemon or reads the local secret.
const machineModeStore = machineModeFile(join(app.getPath('userData'), 'machine.json'));
const decidedMode = decideMachineMode({
    // A packaged app takes its mode from the file alone; the override is for checkouts and the smoke run.
    override: !app.isPackaged || smoke ? parseModeOverride(process.env.RUIMTE_MACHINE) : null,
    stored: machineModeStore.read(),
    traces: hasInstallTraces((name) => existsSync(join(app.getPath('userData'), name))),
    smoke
});
if (decidedMode.write) {
    try {
        machineModeStore.write(decidedMode.write);
    } catch (e) {
        // The traces or the question decide again at the next start.
        console.warn('The machine mode could not be stored:', e instanceof Error ? e.message : e);
    }
}
const machineMode = decidedMode.mode;
const localMachine = machineMode === 'local';
const port = Number(process.env.RUIMTE_PORT ?? defaultPort);
// The home the daemon runs with, where its local secret lives; a checkout uses the dev home, as the server's `bun dev` does.
const ruimteHome = app.isPackaged ? installedRuimteHome() : devRuimteHome();

function clientRoot(): string {
    return app.isPackaged ? join(process.resourcesPath, 'client') : join(repoRoot, 'apps', 'client', 'dist');
}

// The page is the shell's own, from the build in its resources; only `bun dev` serves it from Vite.
const scheme = createDesktopAppScheme(clientRoot(), devUrl ?? undefined);
const daemonUrl = `http://127.0.0.1:${port}`;

protocol.registerSchemesAsPrivileged([scheme.privileged]);

// A change reaches only through IPC, so `windows` is there by the time one is told.
const clientExtensions = new ClientExtensions(join(app.getPath('userData'), 'extensions'), () => windows.send('extensions:changed'));

function fromAppWindow(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
    return scheme.isAppSender(windows.fromPage(event.sender) !== null, event.senderFrame);
}

const ipc = desktopIpc(createAppIpc(ipcMain, fromAppWindow, (contents) => windows.fromPage(contents)));

const machine = createMachine({ ipc, port, ruimteHome, repoRoot, devUrl, mode: machineMode, publish: (state) => windows.send('service:state', state) });

// The band the client reserves across the sidebar's strip and the toolbar, which the overlay controls share on Linux.
const TITLEBAR_HEIGHT = 48;
const OVERLAY_COLORS = { dark: { color: '#1b1b1f', symbolColor: '#ececf1' }, light: { color: '#ffffff', symbolColor: '#18181b' } };

/*
 * The client owns the theme and reports it with its color, so `styles.css` stays the one place the
 * token is written; the shell paints it on the window controls, the window and every webview's
 * `prefers-color-scheme`.
 */
const theme = createTheme({
    nativeTheme,
    windows: () => windows.all(),
    // The ground the splash screen starts on (`apps/client/src/splash/player.ts`).
    background: nativeTheme.shouldUseDarkColors ? '#08080a' : '#f4f4f5',
    overlay: { height: TITLEBAR_HEIGHT, colors: OVERLAY_COLORS },
    // Controls over the page cover the side panels' own buttons there, so Windows gets its title bar and menu bar.
    nativeFrame: process.platform === 'win32'
});

let browserRoutes: ReturnType<typeof installBrowserRoutes>;

/* Nothing but the app loads in its window: a dropped link or file would otherwise take the bridge with it. */
function guardAppNavigation(contents: Electron.WebContents): void {
    contents.on('will-navigate', (event) => {
        const verdict = scheme.navigation(event.url);
        if (verdict === 'allow') {
            return;
        }
        event.preventDefault();
        if (verdict === 'external') {
            void shell.openExternal(event.url);
        }
    });
    // Nobody chose where a redirect goes, so one that leaves the app only stops.
    contents.on('will-redirect', (event) => {
        const verdict = event.isMainFrame ? scheme.navigation(event.url) : appSubframeNavigation(event.url, event.frame, scheme.isAppUrl);
        if (verdict !== 'allow') {
            event.preventDefault();
        }
    });
    // The main frame is `will-navigate`'s, which is the one that may hand a link to the system browser.
    contents.on('will-frame-navigate', (event) => {
        if (!event.isMainFrame && appSubframeNavigation(event.url, event.frame, scheme.isAppUrl) !== 'allow') {
            event.preventDefault();
        }
    });
}

installPower(ipc);

const agentActivity = installAgentActivity(ipc);
const captureHolds = installCaptureHolds(ipc, {
    language: shellLanguage,
    window: (id) => windows.all().find((window) => window.id === id)
});
const windowClosing = installWindowClosing(ipc, { window: (id) => windows.all().find((window) => window.id === id) });

/* Before anything closes the windows: what they record and what they did not save yet. False keeps the app open. */
function settleWindows(asker?: number): Promise<boolean> {
    return windowClosing.settle(
        () => windows.all().map((window) => window.id),
        asker,
        () => captureHolds.settle()
    );
}

const interfaceLanguage = installLanguage(ipc);

/* The language of a native question: the interface's, or the system's first until a page said which. */
function shellLanguage(): string | undefined {
    return interfaceLanguage.current() ?? app.getPreferredSystemLanguages()[0];
}

/* A window that closes or reloads takes what it asked for with it; its page asks again once it is back. */
function dropWindowShares(windowId: number): void {
    agentActivity.drop(windowId);
    guests.capture.drop(windowId);
    captureControls.drop(windowId);
    captureHolds.set(windowId, null);
    windowClosing.drop(windowId);
}

const quit = createQuit({
    app,
    machine,
    ask: () => askBeforeQuit(),
    settleWindows,
    switchedOff: () => localMachine && machineModeStore.read() === 'none',
    sendReports: (ms) => sendShellReports(ms),
    calledOff: () => {
        windowChannels.setLeaving(false);
        windowClosing.calledOff();
    },
    later: (run, ms) => {
        const timer = setTimeout(run, ms);

        return () => clearTimeout(timer);
    }
});

/*
 * Under `bun dev` the launcher hands down a pipe (`scripts/launch.ts`); when it closes the app quits
 * without asking. A signal cannot tell: Chromium turns the first SIGINT into a quit the question holds up.
 */
const launcherPipe = process.env[LAUNCHER_PIPE_VARIABLE];
delete process.env[LAUNCHER_PIPE_VARIABLE];
if (launcherPipe !== undefined) {
    const pipe = new Socket({ fd: Number(launcherPipe), readable: true, writable: false });
    pipe.on('close', () => quit.now());
    pipe.on('error', () => undefined);
    pipe.resume();
    pipe.unref();
}

// The machine is asked what runs on it only when the quit ends it; the last window may be gone already.
async function askBeforeQuit(stopsMachine = machine.stopsOnQuit()): Promise<boolean> {
    const survives = machine.controller.survivesQuit(stopsMachine);
    const question = quitQuestion({
        language: shellLanguage(),
        survives,
        elsewhere: !localMachine,
        windows: agentActivity.total(),
        machine: survives ? null : await askDaemonWork(machine.daemonPort)
    });
    if (question === null) {
        return true;
    }
    const parent = windows.focused();
    const { response } = parent ? await dialog.showMessageBox(parent, question) : await dialog.showMessageBox(question);
    return response === 0;
}

const pageKeys = createPageKeys();

/* The windows of a cold start play the splash screen; one that opens later, or again after a quit that was called off, does not. */
let coldStart = true;

/*
 * The caller already asked, so the quit that follows asks nothing; it still takes down the service this
 * installation owns when the choice said so. Under `bun dev` the relaunched app is no longer tied to
 * the launcher's pipe, so Ctrl+C in that terminal does not close it.
 */
async function relaunchApp(args?: string[]): Promise<void> {
    if (!(await settleWindows())) {
        return;
    }

    quit.now({ ...(process.env.APPIMAGE ? { execPath: process.env.APPIMAGE } : {}), ...(args ? { args } : {}) });
}

installMachineMode(ipc, {
    mode: machineMode,
    machine,
    store: machineModeStore,
    settleWindows,
    calledOff: (asker) => (asker === undefined ? windowClosing.calledOff() : windowClosing.gaveUp(asker)),
    relaunch: () => void relaunchApp()
});
installSafeMode(ipc, { argv: process.argv, relaunch: (args) => void relaunchApp(args), askBeforeQuit: () => askBeforeQuit().catch(() => true) });

const menu = installMenu(ipc, {
    pageKeys,
    focused: () => windows.focused(),
    keyBypassesPage: () => {
        const focused = webContents.getFocusedWebContents();
        return focused !== null && (isBrowserGuest(focused) || isPreviewGuest(focused));
    },
    canStopMachine: localMachine && machine.support === 'supported',
    stopMachine: () => machine.stopAndQuit(),
    openWindow: () => windows.open(null)
});

const windowState = createWindowState({
    storage: fileStorage(join(app.getPath('userData'), 'window-state.json')),
    displays: () => screen.getAllDisplays(),
    defaults: { width: 1440, height: 900 }
});

function createWindow(
    key: string | null,
    bounds: Partial<Electron.Rectangle> & { width: number; height: number },
    origin: WindowOrigin,
    state: string | null
): Electron.BrowserWindow {
    // `windows.open` calls this in the same tick as the channel that set what it opens with.
    const { view, inactive } = windowChannels.takeOpening();
    // An auxiliary window holds a view or two, such as a terminal on a second screen, so it may be small and starts smaller than the window it left.
    const aux = key !== null && splitAuxWindowKey(key) !== null;
    // One that an Undo opens again has the size it had.
    const startsSmall = aux && origin === 'opened' && !windowState.has(key);
    const window = new BrowserWindow({
        ...bounds,
        ...(startsSmall ? { width: Math.min(bounds.width, OPENING_WIDTH), height: Math.min(bounds.height, 640) } : {}),
        ...(aux ? { minWidth: 360, minHeight: 240 } : { minWidth: 800, minHeight: 500 }),
        show: false,
        ...theme.windowOptions(),
        webPreferences: {
            preload: join(here, 'preload.cjs'),
            contextIsolation: true,
            nodeIntegration: false,
            // The bridge, the local secret included, stays in the top frame: a visual's page runs in a frame of this page.
            nodeIntegrationInSubFrames: false,
            webviewTag: true,
            // Electron leaves the elastic bounce of macOS off unless a window asks; a scroller then bounces at its end.
            scrollBounce: true,
            // `app.getLocale()` is the bundle's language, `en-US` even on a Dutch Mac; these follow the
            // Region setting and the language order of System Settings.
            additionalArguments: [
                `${LOCALE_ARGUMENT}${app.getSystemLocale()}`,
                `${LANGUAGES_ARGUMENT}${app.getPreferredSystemLanguages().join(',')}`,
                `${MACHINE_ARGUMENT}${machineMode}`,
                // Under `bun dev` the page reaches its machine through Vite's proxy on its own origin instead.
                ...(localMachine && !devUrl ? [`${DAEMON_URL_ARGUMENT}${daemonUrl}`] : []),
                // An auxiliary window has no wordmark and stands beside the window that plays it.
                ...(coldStart && !aux && !smoke ? [SPLASH_ARGUMENT] : [])
            ]
        }
    });
    const id = window.id;
    const contents = window.webContents;
    windowChannels.opened(window, key);
    // A window back from the last session or the first of a start is no window a person opened.
    if (origin === 'opened') {
        usage.windowOpened();
    }
    window.once('ready-to-show', () => (inactive ? window.showInactive() : window.show()));
    contents.on('before-input-event', (_event, input) => pageKeys.saw(input));
    window.on('close', (event) => {
        if (!windowClosing.mayClose(id, () => !window.isDestroyed() && window.close())) {
            event.preventDefault();
        }
    });
    // A page that still holds a recording refuses after all.
    contents.on('will-prevent-unload', () => windowClosing.calledOff(id));
    window.on('closed', () => {
        menu.forget(id);
        dropWindowShares(id);
        // The last window took the page that answers the menu with it, and Quit still has to be there.
        if (windows.all().every((other) => other === window)) {
            menu.setStatic();
        }
    });
    // Reset client-owned state on main-frame reload; a subframe that loads leaves it alone.
    contents.on('did-start-loading', () => {
        if (!contents.isLoadingMainFrame()) {
            return;
        }
        dropWindowShares(id);
        menu.forget(id);
        if (windows.focused() === window) {
            menu.setStatic();
        }
    });
    quit.watch(window);
    let recoveredAt = 0;
    // Without a page nobody answers a command, but Quit still has to be there.
    contents.on('render-process-gone', (_event, details) => {
        dropWindowShares(id);
        menu.forget(id);
        if (windows.focused() === window) {
            menu.setStatic();
        }
        // Electron leaves a dead page blank; the window's address holds what it showed, so a reload puts it back.
        // A page that dies again within a minute stays down rather than crash in a loop.
        const now = Date.now();
        if (details.reason === 'clean-exit' || window.isDestroyed() || now - recoveredAt < 60_000) {
            return;
        }
        recoveredAt = now;
        contents.reload();
    });
    // In fullscreen macOS hides the traffic lights, so the client can take the room back.
    theme.followWindowControls(window, (state) => contents.send('window:controls', state));
    // Links a page opens in a new window go to the system browser, never to another Electron window.
    contents.setWindowOpenHandler(({ url }) => {
        if (isExternalLink(url)) {
            void shell.openExternal(url);
        }
        return { action: 'deny' };
    });
    guardAppNavigation(contents);
    browserRoutes.attachApp(contents);
    // The smoke run opens its one window the way a start without a session does.
    // A window back from the last session starts nothing until a person comes to it.
    void window
        .loadURL(inSafeMode(windowUrl(scheme.url, key, origin === 'first' || smoke, view, state, origin === 'session' && !smoke), safeMode))
        .catch(() => undefined);
    return window;
}

const windows = createWindows({
    state: windowState,
    // Where the one window stood before there were several.
    formerKey: 'main',
    session: fileStorage(join(app.getPath('userData'), 'window-session.json')),
    create: quit.windows(createWindow, () => new BrowserWindow({ show: false })),
    onFront: (window) => menu.applyOf(window)
});

// Set once on the shared session: a handler per window would leave only the last one able to ask.
function sealAppSession(): void {
    const own = session.defaultSession;
    own.setPermissionCheckHandler((requester, permission, _origin, details) =>
        allowAppPermission({
            permission,
            appMainFrame: requester !== null && windows.fromPage(requester) !== null && details.isMainFrame,
            mediaTypes: details.mediaType === undefined ? [] : [details.mediaType],
            armedCapture: guests.capture.armed(requester)
        })
    );
    own.setPermissionRequestHandler((requester, permission, callback, details) => {
        callback(
            allowAppPermission({
                permission,
                appMainFrame: windows.fromPage(requester) !== null && details.isMainFrame,
                mediaTypes: 'mediaTypes' in details ? (details.mediaTypes ?? []) : [],
                armedCapture: guests.capture.armed(requester)
            })
        );
    });
    // A window's `getDisplayMedia()` gets what it armed (`page-capture.ts`) and nothing else: no picker,
    // no screen, no audio. Null refuses it with an AbortError in the page.
    own.setDisplayMediaRequestHandler((request, callback) => callback(guests.capture.answer(request)));
}

const guests = installGuests(ipc, { windowOf: (contents) => windows.fromContents(contents), windowOfPage: (contents) => windows.fromPage(contents) });
const guestQuestions = installGuestQuestions(ipc, {
    language: shellLanguage,
    windowOf: (contents) => windows.fromContents(contents)
});
const captureControls = installCaptureControls(ipc, { here, language: () => interfaceLanguage.current() ?? undefined });
installDialogs(ipc, () => interfaceLanguage.current() ?? undefined);
installExtensions(ipc, clientExtensions);
const render = installRender(ipc, {
    answer: answerRenderRequest,
    projectOf: (window) => windows.keyOf(window)
});
const secrets = installSecrets(
    ipc,
    localMachine ? { hand: (key) => handVoiceKey(machine.daemonPort, key), clear: () => clearVoiceKey(machine.daemonPort) } : null
);
installSpeech(ipc, { ruimteHome, repoRoot, send: (channel, payload) => windows.send(channel, payload), windows: () => windows.all() });
// Without a machine of its own the app may still run its quiet one, for an extension that needs a machine here.
const hostMachine =
    machineMode === 'none'
        ? installHost(ipc, {
              port: Number(process.env.RUIMTE_HOST_PORT ?? (app.isPackaged ? HOST_PORT : DEV_HOST_PORT)),
              home: hostRuimteHome(app.getPath('userData')),
              repoRoot
          })
        : null;
installPageAccess(ipc, {
    language: shellLanguage,
    windowOf: (contents) => windows.fromContents(contents)
});
const login = installLogin(ipc);
const usage = installUsage(ipc, { mode: machineMode, ruimteHome, signedIn: login.signedIn });
if (localMachine && process.platform === 'darwin') {
    installComputerUseReveal(ipc, repoRoot);
    installQuickLook(ipc, { ruimteHome, keyOf: (window) => windows.keyOf(window) });
}

const windowChannels = installWindows(ipc, { windows, theme });

const updates = installUpdates(ipc, {
    windows,
    machine,
    askBeforeQuit,
    settleWindows,
    confirmQuit: (confirmed) => {
        quit.allow(confirmed);

        if (!confirmed) {
            windowClosing.calledOff();
        }

        // An install closes the windows before `before-quit` fires.
        windowChannels.setLeaving(confirmed);
    }
});

/*
 * An external display that sleeps on a lock takes the Space of a window in full screen with it, which
 * leaves that window on no display. macOS moves windows a moment after the event, so this waits for it.
 */
function followDisplays(): void {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const settle = (): void => {
        if (timer !== null) {
            clearTimeout(timer);
        }
        timer = setTimeout(() => {
            timer = null;
            windows.bringBack();
        }, 1000);
    };
    screen.on('display-removed', settle);
    screen.on('display-added', settle);
    powerMonitor.on('unlock-screen', settle);
    powerMonitor.on('resume', settle);
}

/* One window on what the page remembers, whatever the last session left open. */
async function runSmokeWindow(): Promise<void> {
    const window = windows.open(null);
    // Before the wait: the preload has already run once the page has loaded.
    window.webContents.on('preload-error', (_event, path, error) => console.log(`smoke: preload error in ${path}: ${error.message}`));
    await new Promise<void>((resolve) => window.webContents.once('did-finish-load', () => resolve()));
    await runSmoke(window, {
        appUrl: scheme.url,
        capturePath,
        titleBarHeight: TITLEBAR_HEIGHT,
        scaleFactorOf: (shown) => screen.getDisplayMatching(shown.getBounds()).scaleFactor
    });
}

// Chromium bounces a scroller at its end only on macOS by default; Windows and Linux get the same through this feature.
if (process.platform !== 'darwin') {
    app.commandLine.appendSwitch('enable-features', 'ElasticOverscroll');
}

// AppKit adds a Full Screen row of its own to a menu called View, since it does not take the `togglefullscreen` role for one; the client's row stays.
if (process.platform === 'darwin') {
    systemPreferences.setUserDefault('NSFullScreenMenuItemEverywhere', 'boolean', false);
}

if (!app.requestSingleInstanceLock()) {
    app.quit();
} else {
    // The menu stays set, so its keys keep working; the logo in the sidebar shows it (`hasLogoMenu`).
    if (process.platform === 'win32') {
        app.on('browser-window-created', (_event, window) => window.setMenuBarVisibility(false));
    }
    app.on('web-contents-created', (_event, contents) => {
        /* Every webview says when it takes the focus: a press inside one never reaches the
           client's page, and the grid has to know which cell the keyboard went to. */
        if (contents.getType() === 'webview') {
            contents.on('focus', () => windows.fromContents(contents)?.webContents.send('guest:focus', contents.id));
        }
        if (contents.getType() === 'window') {
            contents.on('context-menu', (_e, params) => guests.pageContextMenu(contents, params));
            return;
        }
        if (isPreviewGuest(contents)) {
            routePreviewLinks(contents);
            contents.on('context-menu', (_e, params) => guests.contextMenu(contents, params, 'preview'));
            return;
        }
        if (isBrowserGuest(contents)) {
            guestQuestions.watch(contents);
            contents.on('context-menu', (_e, params) => guests.contextMenu(contents, params, 'browser'));
        }
    });

    // Fires before the windows close, so an auxiliary window that goes with the quit is not taken for one a person closed.
    app.on('before-quit', () => windowChannels.setLeaving(true));

    windows.attach(app, { confirmQuit: (request) => quit.confirm(request) });
    quit.attach();

    app.on('will-quit', () => {
        usage.quit();
        hostMachine?.stop();
    });

    void app.whenReady().then(async () => {
        menu.setStatic();
        protocol.handle(scheme.scheme, (request) => answerAppRequest(scheme, request, clientExtensions));
        if (devUrl !== null) {
            serveDevExtensionFiles(devUrl, clientExtensions);
        }
        sealAppSession();
        sealPreviewSession();
        render.sealSession();
        browserRoutes = installBrowserRoutes(fromAppWindow, join(here, 'guest.cjs'), installMachinePorts(ipc, join(here, 'guest.cjs')).owns, guestQuestions);
        followDisplays();
        // Beside the windows, which reach it once it proved itself; one that does not come up leaves its extensions without a machine.
        void hostMachine?.startIfNeeded().catch((e: unknown) => console.warn('The machine for extensions did not start:', e instanceof Error ? e.message : e));
        await startApp({
            localMachine,
            startMachine: () => machine.start(),
            moveStorage: () =>
                devUrl ? Promise.resolve(() => undefined) : moveLegacyStorage(port, join(app.getPath('userData'), 'storage-moved-to-app-scheme')),
            restoreWindows: () => {
                windows.restore();
                coldStart = false;
            },
            startUpdater: () => updates.start(),
            machineReady: () => {
                machine.ready();
                usage.started();
                void secrets.handOverVoiceKey();
            },
            fail: (message) => {
                dialog.showErrorBox('Ruimte', message);
            },
            quit: () => quit.now(),
            ...(smoke ? { smoke: runSmokeWindow } : {})
        });
    });
}
