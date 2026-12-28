import { ipcSubscriber } from '@adecore/shell/bridge';
import type { DesktopBridge } from '@ruimte/desktop-bridge';
import {
    BROWSER_CONTROL_ARGUMENT,
    parseBrowserControlAttachment,
    parseBrowserControlBinding,
    parseBrowserControlPorts,
    parseBrowserControlToDesktop,
    subscribeBrowserControl
} from '@ruimte/desktop-bridge/browser-control';
import type { EventArgs, EventChannel, InvokeArgs, InvokeChannel, InvokeResult, SendArgs, SendChannel } from '@ruimte/desktop-bridge/ipc';
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { DAEMON_URL_ARGUMENT, LANGUAGES_ARGUMENT, LOCALE_ARGUMENT, modeFromArgv } from './machine-argument';

function argument(prefix: string): string | undefined {
    return process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length) || undefined;
}

/* The three ways a page talks to the main process, each typed by the channel table in `@ruimte/desktop-bridge/ipc`. */
function invoke<C extends InvokeChannel>(channel: C, ...args: InvokeArgs<C>): Promise<InvokeResult<C>> {
    return ipcRenderer.invoke(channel, ...args);
}

function send<C extends SendChannel>(channel: C, ...args: SendArgs<C>): void {
    ipcRenderer.send(channel, ...args);
}

const subscribe = ipcSubscriber(ipcRenderer);

function on<C extends EventChannel>(channel: C) {
    return subscribe<EventArgs<C>>(channel);
}

const machineMode = modeFromArgv(process.argv);

/* The local secret and the service switch belong to a machine this app runs; without one they are not even offered. */
const localMachineBridge = {
    localSecret: () => invoke('daemon:local-secret'),
    takeStartupMs: () => invoke('usage:startup'),
    countUsage: (name) => send('usage:count', name),
    backgroundService: {
        state: () => invoke('service:state'),
        onState: on('service:state'),
        setKeepRunning: (keepRunning) => invoke('service:set-keep-running', keepRunning),
        enableLinger: () => invoke('service:enable-linger'),
        restartNow: () => invoke('service:restart-now'),
        restartWhenIdle: () => invoke('service:restart-when-idle'),
        stopMachine: () => send('service:stop-machine')
    }
} satisfies Pick<DesktopBridge, 'localSecret' | 'takeStartupMs' | 'countUsage' | 'backgroundService'>;

const localMacBridge = {
    revealComputerUse: () => invoke('shell:reveal-computer-use'),
    previewFile: (path) => invoke('quick-look:show', path),
    closeFilePreview: () => send('quick-look:close')
} satisfies Pick<DesktopBridge, 'previewFile' | 'closeFilePreview' | 'revealComputerUse'>;

const browserControlBridge = {
    async attachBrowserControl(attachment) {
        const valid = parseBrowserControlAttachment(attachment);
        return valid !== null && (await invoke('browser-control:attach', valid)) === true;
    },
    async updateBrowserControlPorts(ports) {
        const valid = parseBrowserControlPorts(ports);
        return valid !== null && (await invoke('browser-control:update-ports', valid)) === true;
    },
    async stopBrowserControl(binding) {
        const valid = parseBrowserControlBinding(binding);
        return valid !== null && (await invoke('browser-control:stop', valid)) === true;
    },
    sendBrowserControl(message) {
        const valid = parseBrowserControlToDesktop(message);
        if (!valid) {
            return false;
        }
        send('browser-control:send', valid);
        return true;
    },
    onBrowserControl: (binding, listener) => subscribeBrowserControl(binding, on('browser-control:message'), listener)
} satisfies Pick<DesktopBridge, 'attachBrowserControl' | 'updateBrowserControlPorts' | 'stopBrowserControl' | 'sendBrowserControl' | 'onBrowserControl'>;

const bridge = {
    extensions: {
        list: () => invoke('extensions:list'),
        install: (pack, options) => invoke('extensions:install', pack, options),
        remove: (id) => invoke('extensions:remove', id),
        setEnabled: (id, enabled) => invoke('extensions:set-enabled', id, enabled),
        link: (folder, revision, enabled) => invoke('extensions:link', folder, revision, enabled),
        unlink: (id) => invoke('extensions:unlink', id),
        onChanged: on('extensions:changed')
    },
    platform: process.platform,
    bindBrowserRoute: (binding) => invoke('browser:bind-route', binding),
    onBrowserRouteBlocked: on('browser:route-blocked'),
    // The main process advertises this version only after installing the matching handlers.
    ...(process.isMainFrame && process.argv.includes(BROWSER_CONTROL_ARGUMENT) ? browserControlBridge : {}),
    browserDriven: (webContentsId) => send('browser:driven', webContentsId),
    openMachinePorts: (request) => invoke('machine-ports:open', request),
    closeMachinePorts: (id) => send('machine-ports:close', id),
    machinePortsSend: (message) => send('machine-ports:send', message),
    onMachinePorts: on('machine-ports:message'),
    versions: { electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node },
    /* Handed down as an argument rather than fetched, because `app` is the main process alone and
       the client needs both before it draws its first word or its first number. */
    systemLocale: argument(LOCALE_ARGUMENT),
    systemLanguages: argument(LANGUAGES_ARGUMENT)?.split(','),
    daemonUrl: argument(DAEMON_URL_ARGUMENT),
    pickFolder: (initialPath) => invoke('dialog:pick-folder', initialPath),
    openExternal: (url) => invoke('shell:open-external', url),
    openSystemSettings: (url) => invoke('shell:open-system-settings', url),
    /* Only this side can say where a dragged file came from: `File.path` was taken out of Electron
       and the renderer has no `webUtils`. Empty for anything that is not a file on disk. */
    pathForFile: (file) => webUtils.getPathForFile(file) || null,
    openGuestDevTools: (webContentsId) => send('devtools:guest', webContentsId),
    capturePage: (webContentsId) => invoke('browser:capture', webContentsId),
    captureWindow: (rect) => invoke('capture:window', rect),
    armCapture: (target) => invoke('capture:arm', target),
    endCapture: (grantId) => send('capture:end', grantId),
    onCapturePointer: on('capture:pointer'),
    /* Straight into the folder a person set; writing, ending and aborting are the save streams' own channels. */
    captureFiles: {
        begin: (suggestedName, mime) => invoke('save-stream:begin-capture', suggestedName, mime),
        write: (id, bytes) => invoke('save-stream:write', id, bytes),
        end: (id) => invoke('save-stream:end', id),
        abort: (id) => invoke('save-stream:abort', id),
        reveal: (path) => invoke('save-stream:reveal', path),
        folder: () => invoke('capture:folder'),
        chooseFolder: () => invoke('capture:choose-folder'),
        resetFolder: () => invoke('capture:reset-folder')
    },
    showCaptureControls: (state) => send('capture-controls:show', state),
    onCaptureControlsStop: on('capture-controls:stop'),
    setCaptureHold: (hold) => send('capture:hold', hold),
    onCaptureHoldAnswer: on('capture:hold-answer'),
    onBrowserContextMenu: on('browser:context-menu'),
    browserContextAction: (action) => send('browser:context-action', action),
    onBrowserSignIn: on('browser:sign-in'),
    answerBrowserSignIn: (answer) => send('browser:sign-in-answer', answer),
    acceptBrowserCertificate: (webContentsId) => invoke('browser:accept-certificate', webContentsId),
    onEditMenu: on('page:edit-menu'),
    editAction: (action) => send('page:edit-action', action),
    onGuestFocus: on('guest:focus'),
    onOpenSettings: on('menu:settings'),
    quit: () => send('app:quit'),
    setLanguage: (language) => send('app:language', language),
    setMenu: (spec) => send('menu:set', spec),
    onMenuCommand: on('menu:run'),
    windowControls: () => invoke('window:controls'),
    onWindowControls: on('window:controls'),
    setTheme: (theme) => send('window:theme', theme),
    claimWindow: (key) => invoke('window:claim', key),
    openWindow: (key, view, at) => send('window:open', key, view ?? null, at ?? null),
    onShowView: on('window:show-view'),
    moveToNewWindow: (at) => invoke('window:move-to-new', at ?? null),
    setWindowState: (state) => send('window:state', state),
    closeWindowIfOthers: () => invoke('window:close-if-others'),
    holdTabs: (keys) => invoke('window:hold', keys),
    tabDrag: (phase, key, grab, whole, tabWidth) => invoke('window:tab-drag', phase, key, grab, whole, tabWidth ?? null),
    onShowProject: on('window:show-project'),
    onTakeProject: on('window:take-project'),
    onReleaseProject: on('window:release-project'),
    onTabDragOver: on('window:tab-drag-over'),
    setTabStrip: (rect) => send('window:tab-strip', rect),
    viewDrag: (phase, key, keep) => invoke('window:view-drag', phase, key, keep),
    auxWindows: (project) => invoke('window:aux-list', project),
    onAuxWindows: on('window:aux-changed'),
    onAuxWindowClosed: on('window:aux-closed'),
    postToWindow: (to, message) => invoke('window:post', to, message),
    onWindowMessage: on('window:message'),
    idleState: (thresholdSeconds) => invoke('power:idle-state', thresholdSeconds),
    setAgentActivity: (activity) => send('agents:activity', activity),
    saveFile: (suggestedName, bytes, mime) => invoke('dialog:save-file', suggestedName, bytes, mime),
    renderDocument: (request) => invoke('render:document', request),
    renderFormats: ['pdf', 'png'],
    printDocument: (request) => invoke('render:print', request),
    saveFileStream: {
        begin: (suggestedName, mime) => invoke('save-stream:begin', suggestedName, mime),
        write: (id, bytes) => invoke('save-stream:write', id, bytes),
        end: (id) => invoke('save-stream:end', id),
        abort: (id) => invoke('save-stream:abort', id),
        reveal: (path) => invoke('save-stream:reveal', path)
    },
    openImage: (suggestedName, bytes, mime) => invoke('image:open', suggestedName, bytes, mime),
    chooseSavePath: (request) => invoke('dialog:choose-save-path', request),
    chooseOpenPath: (request) => invoke('dialog:choose-open-path', request),
    openFile: (request) => invoke('dialog:open-file', request),
    copyFiles: (paths) => invoke('clipboard:copy-files', paths),
    updateState: () => invoke('update:state'),
    onUpdateState: on('update:state'),
    configureUpdates: (autoDownload) => invoke('update:configure', autoDownload),
    configureUpdateTrack: (track) => invoke('update:track', track),
    checkForUpdate: () => invoke('update:check'),
    downloadUpdate: () => invoke('update:download'),
    installUpdate: (confirmed) => send('update:install', confirmed === true),
    releaseNotes: (refresh) => invoke('releases:list', refresh === true),
    restartInSafeMode: () => invoke('app:restart-safe-mode'),
    requestMicrophoneAccess: () => invoke('media:request-microphone'),
    openAi: {
        credentialStatus: () => invoke('openai:credential-status'),
        saveApiKey: (apiKey) => invoke('openai:save-api-key', apiKey),
        clearApiKey: () => invoke('openai:clear-api-key'),
        createLiveSession: (sdp, preferences) => invoke('openai:create-live-session', sdp, preferences)
    },
    databaseSecrets: {
        read: (key) => invoke('database:secret-read', key),
        write: (key, secret) => invoke('database:secret-write', key, secret),
        persistent: () => invoke('database:secret-persistent')
    },
    speech: {
        state: () => invoke('speech:state'),
        setEnabled: (enabled) => invoke('speech:enable', enabled),
        start: (id, language) => invoke('speech:start', id, language),
        samples: (id, samples) => invoke('speech:samples', id, samples),
        stop: (id) => invoke('speech:stop', id),
        cancel: (id) => invoke('speech:cancel', id),
        onState: on('speech:state'),
        onEvent: on('speech:event')
    },
    microphone: {
        claim: () => send('microphone:claim'),
        onClaimed: on('microphone:claimed')
    },
    machine: {
        mode: machineMode,
        stopPreview: () => invoke('machine:stop-preview'),
        settleCaptures: () => invoke('machine:settle-captures'),
        choose: (mode) => invoke('machine:choose', mode)
    },
    ...(machineMode === 'local' ? localMachineBridge : {}),
    ...(machineMode === 'local' && process.platform === 'darwin' ? localMacBridge : {}),
    pulsar: {
        addressBook: () => invoke('pulsar:address-book'),
        listen: () => invoke('pulsar:login-listen'),
        callback: () => invoke('pulsar:login-callback'),
        cancel: () => invoke('pulsar:login-cancel'),
        exchange: (payload) => invoke('pulsar:exchange', payload),
        refresh: () => invoke('pulsar:refresh'),
        restore: () => invoke('pulsar:restore'),
        signOut: () => invoke('pulsar:sign-out')
    }
} satisfies DesktopBridge;

contextBridge.exposeInMainWorld('ruimteDesktop', bridge);
