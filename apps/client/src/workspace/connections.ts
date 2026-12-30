import { ChatClient, chatPreferencesPayload, useChatPreferences } from '@adecore/agents-react/chat';
import { useChats, knownAccounts, providerAccountsOf, useProviderAccountsStore, watchProviderAccounts } from '@adecore/agents-react/state';
import type { ProjectSummary } from '@ruimte/contracts';
import i18next from 'i18next';
import { BrowserClient } from '@/clients/browser/browser-client';
import { DeviceClient } from '@/clients/devices/device-client';
import { DiagramClient } from '@/clients/diagram/diagram-client';
import { DrawingClient } from '@/clients/drawing/drawing-client';
import { foldList, foldSummary } from '@/clients/project/list';
import { panelsPort } from '@/clients/project/panels-port';
import { linkToPeer, takeLinkFailure } from '@/clients/project/peer-linker';
import { PeerRenewal } from '@/clients/project/peer-renewal';
import { ProjectClient, type ProjectSink } from '@/clients/project/project-client';
import { RemoteMirror } from '@/clients/project/remote-mirror';
import { claimWindow } from '@/clients/project/window-claim';
import { SessionClient } from '@/clients/terminal/session-client';
import { useChatTextSizes } from '@/state/chat-text-size';
import { chatSinkFor } from '@/state/chats';
import { activeEndpoint, endpointById, endpointIdOfMachine, useEndpoints, type Endpoint } from '@/state/endpoints';
import { endpointKey, isOfEndpoint } from '@/state/keys';
import { isRealMachine } from '@/state/local-machine';
import { forgetMachinePanels } from '@/state/panel-memory';
import { currentProjectKey, type LeaveAnswer } from '@/state/project';
import { sessionSinkFor, useSessions } from '@/state/sessions';
import { textDrafts } from '@/state/text-drafts';
import { nodesOfView, subscribeViewNodes } from '@/state/view-nodes';
import { auxWindowId } from '@/state/window-target';
import { defaultWorkspaceStores } from '@/state/workspace';
import { workspaceOpening } from '@/telemetry/workspace-load';
import type { Transport } from '@/transport-api/transport';
import { fireAndForget } from '@/transport-api/transport';
import { machineAnswers } from '@/transport/features';
import { machineTransport, pool } from '@/transport/index';
import { forgetMachineProviders, machineProviderSink, reapplyMachineProviders, setMachineProviders } from '@/transport/machine-providers';
import { useOptionalConnection } from '@/workspace/context';
import { forgetProjectSessions } from '@/workspace/session-lifecycle';
import { workspaceOf, useWindow, windowWorkspace } from '@/workspace/window';

/*
 * One daemon, as everything inside a workspace sees it. The address and the credential are
 * deliberately not in here. They live on the endpoint row and rotate per connection, and a copy taken
 * when a workspace was built would keep making URLs with a ticket that lapsed since.
 */
export interface Connection {
    endpointId: string;
    transport: Transport;
    sessions: SessionClient;
    chats: ChatClient;
    browsers: BrowserClient;
    devices: DeviceClient;
    projects: ProjectClient;
    drawings: DrawingClient;
    diagrams: DiagramClient;
}

/* The clients of one daemon that write state keyed on that daemon, so several may be alive at once. */
export interface Machine {
    endpointId: string;
    transport: Transport;
    sessions: SessionClient;
    chats: ChatClient;
    browsers: BrowserClient;
    devices: DeviceClient;
    dispose(): void;
}

/*
 * The project a window has open, on the machine it came from. It is built when a project opens and
 * thrown away when it closes or another one takes its place, so it never exists without a project.
 * The stores are the window's own (`defaultWorkspaceStores`); a workspace only brings the clients.
 */
export interface Workspace {
    connection: Connection;
}

export type OpenRequest = { projectId: string } | { folder: string; createFolder: boolean };

const stores = defaultWorkspaceStores;
const machines = new Map<string, Machine>();
const connectionHolds = new WeakMap<Connection, () => void>();
const connectionMirrors = new WeakMap<Connection, RemoteMirror>();
/* Connections whose clients are gone; the window may still show one while a switch replaces it. */
const disposed = new WeakSet<Connection>();
/* Machines whose session and chat rows a closed workspace cleared since their socket last opened. */
const clearedRows = new Set<string>();

/* The store as a project client sees it. Every write names the endpoint it came from. */
function projectSink(endpointId: () => string): ProjectSink {
    const actions = stores.project.getState();
    return {
        setProjects: (projects) => foldList(endpointId(), projects),
        patchProject: (summary) => foldSummary(endpointId(), summary),
        setCurrent: (current, rev) => actions.setCurrent(current, rev, endpointId()),
        setRev: actions.setRev,
        setChosenIcon: actions.setChosenIcon,
        setSummary: actions.setSummary,
        setDirty: actions.setDirty,
        setConflict: actions.setConflict,
        setError: actions.setError,
        setSwitching: actions.setSwitching,
        getState: () => stores.project.getState()
    };
}

function preferencesFor(endpointId: string): ReturnType<typeof chatPreferencesPayload> {
    // A machine that keeps an order of its accounts starts on its top one; an older one on the account picked here.
    const ordered = machineAnswers(pool.statusOf(endpointId), 'accounts.reorder');
    return chatPreferencesPayload(useChatPreferences.getState(), endpointId, knownAccounts(providerAccountsOf(endpointId)), ordered);
}

type MachineWatch = (endpointId: string, transport: Transport) => () => void;

const machineWatches = new Set<MachineWatch>();
/* What each watch started on each machine, so a watch that stops ends on every machine it runs on. */
const runningWatches = new Map<string, Map<MachineWatch, () => void>>();

/*
 * Hears one more thing of every machine until it is stopped, so a feature above the connections listens
 * without them importing it. A watch a workspace adds starts on the machines already built as well.
 */
export function watchEveryMachine(watch: MachineWatch): () => void {
    machineWatches.add(watch);
    for (const [endpointId, running] of runningWatches) {
        const machine = machines.get(endpointId);
        if (machine !== undefined) {
            running.set(watch, watch(endpointId, machine.transport));
        }
    }

    return () => {
        machineWatches.delete(watch);
        for (const running of runningWatches.values()) {
            running.get(watch)?.();
            running.delete(watch);
        }
    };
}

function buildMachine(endpoint: Endpoint): Machine {
    const transport = machineTransport(endpoint.id);
    const running = new Map([...machineWatches].map((watch) => [watch, watch(endpoint.id, transport)]));
    runningWatches.set(endpoint.id, running);
    const stops = [
        () => {
            runningWatches.delete(endpoint.id);
            for (const stop of running.values()) {
                stop();
            }
        },
        watchProviderAccounts(endpoint.id, transport),
        transport.on('provider.changed', ({ providers }) => setMachineProviders(endpoint.id, providers)),
        pool.subscribeStatus(endpoint.id, () => reapplyMachineProviders(endpoint.id)),
        transport.subscribeStatus((status) => {
            if (status === 'open') {
                clearedRows.delete(endpoint.id);
            }
        })
    ];
    const sessions = new SessionClient(transport, sessionSinkFor(endpoint.id));
    const chats = new ChatClient(transport, chatSinkFor(endpoint.id), machineProviderSink(endpoint.id));
    const browsers = new BrowserClient(endpoint.id, transport);
    const devices = new DeviceClient(endpoint.id, transport);
    chats.setPreferences(preferencesFor(endpoint.id));
    return {
        endpointId: endpoint.id,
        transport,
        sessions,
        chats,
        browsers,
        devices,
        dispose(): void {
            for (const stop of stops) {
                stop();
            }
            clearedRows.delete(endpoint.id);
            forgetMachineProviders(endpoint.id);
            sessions.dispose();
            chats.dispose();
            browsers.dispose();
            devices.dispose();
        }
    };
}

/* One machine's clients, kept until the machine is forgotten; they follow its link as it opens and closes. */
function machineOn(endpoint: Endpoint): Machine {
    const existing = machines.get(endpoint.id);
    if (existing) {
        return existing;
    }
    const machine = buildMachine(endpoint);
    machines.set(machine.endpointId, machine);
    return machine;
}

/*
 * The sessions and the threads of one daemon, on that daemon's own socket. Every row they write
 * names their machine (`state/keys.ts`), so a second machine's clients paint nothing of this one's.
 * Null for a machine this client no longer knows. A request meant for a daemon that was forgotten
 * must not land on whichever machine happens to be active.
 */
export function machineFor(endpointId: string): Machine | null {
    const machine = machineIn(useEndpoints.getState().endpoints, endpointId);
    if (machine === null) {
        dropMachine(endpointId);
    }
    return machine;
}

/* The same machine out of a list a render subscribed to, so what it draws follows a machine that becomes known after it. */
export function machineIn(endpoints: readonly Endpoint[], endpointId: string): Machine | null {
    const endpoint = endpoints.find((entry) => entry.id === endpointId);
    return endpoint ? machineOn(endpoint) : null;
}

/*
 * Asks a machine for the session and chat rows a closed workspace took along while the socket stayed open. The
 * clients ask a fresh socket themselves.
 */
export function restoreRows(endpointId: string): void {
    if (!clearedRows.delete(endpointId)) {
        return;
    }

    const machine = machineFor(endpointId);
    void machine?.sessions.loadStatuses();
    void machine?.chats.loadStatuses();
}

/* The active machine always has a row in the endpoint list, so it always has clients. */
function activeMachine(): Machine {
    return machineFor(activeEndpoint().id)!;
}

/*
 * The clients of one workspace, on the socket of the machine its project comes from, holding that
 * machine's link until they are disposed. The drawing client is built first, so the project client
 * can hand it the moment before the project is left and the drawing on screen reaches its own file.
 * `onLoad` runs in the tick the project reaches the stores.
 */
function connect(endpoint: Endpoint, onLoad: (connection: Connection, summary: ProjectSummary) => void): Connection {
    const transport = machineOn(endpoint).transport;
    const endpointId = (): string => endpoint.id;
    // Asked for rather than held: the machine's clients go when its row is forgotten, while this connection stays.
    const machine = (): Machine => machineOn(endpointById(connection.endpointId) ?? endpoint);
    const selfId = (): string => endpointById(connection.endpointId)?.daemonId ?? connection.endpointId;
    const transportOf = (machineId: string): Transport => machineTransport(endpointIdOfMachine(machineId));
    const owner = { flushProject: (): Promise<void> => projects.flush() };
    const drawings = new DrawingClient(transport, stores.drawings, stores.document, stores.project, owner);
    const diagrams = new DiagramClient(transport, stores.diagrams, stores.document, stores.project, owner);
    const peerRenewal = new PeerRenewal({
        selfId,
        transportOf,
        link: (machineId) => linkToPeer(machineId, transport),
        linkFailed: takeLinkFailure
    });
    const mirror = new RemoteMirror({
        projectId: () => {
            const { current, currentEndpointId, switching } = stores.project.getState();
            return current !== null && currentEndpointId === connection.endpointId && !switching ? current.projectId : null;
        },
        selfId,
        views: () => stores.document.getState().views,
        nodesOf: nodesOfView,
        // The project reaching its store is a change too: the document may have landed before the project did.
        subscribe: (listener) => {
            const offNodes = subscribeViewNodes(listener);
            const offProject = stores.project.subscribe((state, previous) => {
                if (
                    state.current?.projectId !== previous.current?.projectId ||
                    state.switching !== previous.switching ||
                    state.currentEndpointId !== previous.currentEndpointId
                ) {
                    listener();
                }
            });
            return () => {
                offNodes();
                offProject();
            };
        },
        links: async (projectId) =>
            machineAnswers(connection.transport.connection, 'remote.list') ? (await connection.transport.request('remote.list', { projectId })).links : [],
        transportOf,
        renewPeer: (machineId) => peerRenewal.ensure(machineId)
    });
    const projects = new ProjectClient(transport, stores.canvases, stores.document, panelsPort, projectSink(endpointId), {
        remote: { close: () => mirror.close(), release: () => mirror.release() },
        drawings: stores.drawings,
        diagrams: stores.diagrams,
        beforeLeave: async (): Promise<void> => {
            await Promise.all([drawings.flushOrKeep(), diagrams.flushOrKeep()]);
        },
        forgetSessions: forgetProjectSessions,
        afterResume: async (): Promise<void> => {
            // Not waited for: a save the machine refuses waits for this resume itself.
            textDrafts.retry(connection.endpointId);
            await Promise.all([drawings.resume(), diagrams.resume()]);
        },
        onLoad: (summary) => {
            onLoad(connection, summary);

            // An auxiliary window would hold on to an answer the window with the project already gave.
            if (auxWindowId() === null) {
                textDrafts.restore(connection.endpointId, summary.projectId);
            } else {
                textDrafts.retry(connection.endpointId);
            }

            restoreRows(connection.endpointId);
        },
        endpointId
    });
    const connection: Connection = {
        endpointId: endpoint.id,
        transport,
        get sessions(): SessionClient {
            return machine().sessions;
        },
        get chats(): ChatClient {
            return machine().chats;
        },
        get browsers(): BrowserClient {
            return machine().browsers;
        },
        get devices(): DeviceClient {
            return machine().devices;
        },
        projects,
        drawings,
        diagrams
    };
    connectionHolds.set(connection, pool.hold(endpoint));
    connectionMirrors.set(connection, mirror);
    mirror.start();
    return connection;
}

/*
 * Lets go of a connection's clients and its hold on the machine's link, which over a broker is a
 * WebRTC channel on both ends. False when that already happened.
 */
function dropClients(connection: Connection): boolean {
    if (disposed.has(connection)) {
        return false;
    }
    disposed.add(connection);
    connectionHolds.get(connection)?.();
    connectionHolds.delete(connection);
    connectionMirrors.get(connection)?.dispose();
    connectionMirrors.delete(connection);
    connection.projects.dispose();
    connection.drawings.dispose();
    connection.diagrams.dispose();
    return true;
}

/*
 * Lets go of everything a connection built. The rows of that machine's sessions and chats go too;
 * they are about the nodes of the project that left, and the next one attaches its own.
 */
function disposeConnection(connection: Connection): void {
    if (!dropClients(connection)) {
        return;
    }
    useSessions.getState().clear(connection.endpointId);
    useChats.getState().forgetWhere((key) => isOfEndpoint(key, connection.endpointId));
    clearedRows.add(connection.endpointId);
}

interface ProjectOn {
    endpointId: string;
    projectId: string;
}

function projectInStores(): ProjectOn | null {
    const { current, currentEndpointId } = stores.project.getState();
    return current && currentEndpointId ? { endpointId: currentEndpointId, projectId: current.projectId } : null;
}

function releaseUnless(connection: Connection, projectId: string, kept: ProjectOn | null): void {
    if (kept?.endpointId === connection.endpointId && kept.projectId === projectId) {
        return;
    }
    void fireAndForget('project.release', connection.transport.request('project.release', { projectId }));
}

/* Thrown out of an open that a later one overtook, before the stores take its project. */
class Overtaken extends Error {}

/* The answer to opening a project this window is deleting: what is typed there would go with it unsaved. */
class BeingDeleted extends Error {
    constructor() {
        super(i18next.t('project:error.beingDeleted'));
    }
}

/* What this window does to a project, by its key, of which only one goes on at a time. */
const deletions = new Set<string>();
const openings = new Set<{ key: string }>();

export function isOpening(key: string): boolean {
    return [...openings].some((opening) => opening.key === key);
}

/* Runs the steps that open a project, a way back to it included, or refuses while the project is being deleted. */
export async function whileOpening<T>(key: string, open: () => Promise<T>): Promise<T> {
    if (deletions.has(key)) {
        throw new BeingDeleted();
    }

    const opening = { key };
    openings.add(opening);

    try {
        return await open();
    } finally {
        openings.delete(opening);
    }
}

/* Runs the deletion of a project, or answers false while it is opening or being deleted already. */
export async function whileDeleting(key: string, remove: () => Promise<boolean>): Promise<boolean> {
    if (isOpening(key) || deletions.has(key)) {
        return false;
    }

    deletions.add(key);

    try {
        return await remove();
    } finally {
        deletions.delete(key);
    }
}

let opens = 0;
let shownOpen = 0;

/*
 * Opens a project in a new workspace and puts it on screen. The window moves in the same tick the
 * project reaches the stores, so nothing is drawn with the old connection over the new project. A
 * project that does not open leaves the window as it was and takes its clients with it. Of two opens
 * on their way at once, the later one ends up on screen whichever machine answers first.
 */
export async function enterWorkspace(endpointId: string, request: OpenRequest): Promise<void> {
    const endpoint = endpointById(endpointId);
    if (!endpoint || !isRealMachine(endpointId)) {
        throw new Error(i18next.t('machines:link.notInList'));
    }
    opens += 1;
    const ticket = opens;
    workspaceOpening();
    const connection = connect(endpoint, (opened, summary) => {
        if (ticket < shownOpen) {
            releaseUnless(opened, summary.projectId, projectInStores());
            throw new Overtaken();
        }
        // The one place where a project goes live, whichever way led here: a folder names its project only now.
        if (deletions.has(endpointKey(opened.endpointId, summary.projectId))) {
            releaseUnless(opened, summary.projectId, null);
            throw new BeingDeleted();
        }
        // An earlier open that this one overtook answered first and took the window. Nothing of it is
        // written, since the stores are about to take this project.
        const shown = windowWorkspace()?.connection;
        if (shown && shown !== opened && !disposed.has(shown)) {
            const left = projectInStores();
            if (left) {
                releaseUnless(shown, left.projectId, { endpointId: opened.endpointId, projectId: summary.projectId });
            }
            disposeConnection(shown);
        }
        shownOpen = ticket;
        useEndpoints.getState().setActive(opened.endpointId);
        useWindow.getState().show({ kind: 'workspace', workspace: { connection: opened } });
    });
    try {
        if ('projectId' in request) {
            await connection.projects.openProject(request.projectId);
        } else {
            await connection.projects.openFolder(request.folder, request.createFolder);
        }
    } catch (e) {
        // The window shows the open that overtook this one, and the rows of a shared machine are its rows too.
        if (e instanceof Overtaken) {
            dropClients(connection);
            return;
        }
        const shown = windowWorkspace()?.connection;
        if (shown && shown !== connection && shown.endpointId === connection.endpointId && !disposed.has(shown)) {
            // An earlier open on the same machine took the window meanwhile, so the rows are that project's.
            dropClients(connection);
        } else if (shown !== connection) {
            disposeConnection(connection);
        }
        throw e;
    }
}

/*
 * Lets go of the open project for another one. The window keeps showing it until the next project
 * is in, and the stores keep what they hold, but nothing saves any more. The project client wrote
 * what was pending and the daemon was told the project is released.
 */
export async function leaveWorkspace(leaving?: LeaveAnswer): Promise<void> {
    const workspace = windowWorkspace();
    if (!workspace || disposed.has(workspace.connection)) {
        return;
    }
    await workspace.connection.projects.leave(leaving);
    // Another project may have opened while this one was saved, and it is not the one that leaves.
    if (windowWorkspace() === workspace) {
        // Nothing is open under the views on screen now; a drawing client built for the next project must not open theirs.
        stores.project.getState().setSwitching(true);
    }
    disposeConnection(workspace.connection);
}

let exit: Promise<void> | null = null;

/*
 * Gives the window to one exit. From here to the release that comes back the project takes no edits and no other exit
 * starts, so an exit asks everything before this. Null while another exit has the window.
 */
function holdWindow(): (() => void) | null {
    if (exit !== null) {
        return null;
    }

    const { promise, resolve } = Promise.withResolvers<void>();
    exit = promise;
    useWindow.setState({ frozen: true });

    return () => {
        exit = null;
        useWindow.setState({ frozen: windowWorkspace() !== null && !workspaceIsLive() });
        resolve();
    };
}

/* The same for a way out that a person cannot be told to try again, which waits for the exit under way. */
export async function holdWindowNext(): Promise<() => void> {
    let release = holdWindow();

    while (release === null) {
        await exit;
        release = holdWindow();
    }

    return release;
}

/* The project an exit is about, taken before the exit asks a person anything. */
export interface Departure {
    readonly key: string;
    readonly workspace: Workspace;
    /* Gives the window to this exit until the release that comes back. Null when the project is no longer open here, or another exit is under way. */
    hold(): (() => void) | null;
}

export function departing(): Departure | null {
    const workspace = windowWorkspace();
    const key = currentProjectKey();

    if (workspace === null || key === null) {
        return null;
    }

    return { key, workspace, hold: () => (windowWorkspace() === workspace && workspaceIsLive() ? holdWindow() : null) };
}

/* False for a window without a project, and for one that still shows the project it left. */
export function workspaceIsLive(): boolean {
    const workspace = windowWorkspace();

    return workspace !== null && !disposed.has(workspace.connection);
}

/* The start screen, with nothing of the workspace left: no clients, no hold, empty stores, and no project this window keeps from another. */
export function showStart(): void {
    const workspace = windowWorkspace();
    if (workspace) {
        disposeConnection(workspace.connection);
    }
    stores.document.getState().load(null, null);
    panelsPort.load(undefined);
    stores.project.getState().setCurrent(null, 0, null);
    stores.project.getState().setSwitching(false);
    useWindow.getState().show({ kind: 'start' });
    void claimWindow(null);
}

/* The copy of its remote nodes the open project keeps on the machines they run on; null on the start screen. */
export function remoteMirror(): RemoteMirror | null {
    const workspace = windowWorkspace();
    return workspace ? (connectionMirrors.get(workspace.connection) ?? null) : null;
}

export function useWorkspace(): Workspace | null {
    return useWindow((s) => workspaceOf(s.content));
}

/*
 * The machine a surface outside the workspace works on: the palette, a global dialog. Inside a
 * workspace it is that workspace's; on the start screen it is the active machine.
 */
export function useFocusedMachine(): { endpointId: string; transport: Transport } {
    const inside = useOptionalConnection();
    const workspace = useWorkspace();
    const activeId = useEndpoints((s) => s.activeId);
    const connection = inside ?? workspace?.connection ?? null;
    return connection ?? { endpointId: activeId, transport: machineTransport(activeId) };
}

/* A stand-in that looks the client up on every property, so a call site holds on to nothing a switch replaced. */
function forwarding<T extends object>(pick: () => T): T {
    return new Proxy({} as T, {
        get(_target, property) {
            const client = pick();
            const value = Reflect.get(client, property) as unknown;
            return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(client) : value;
        }
    });
}

/* One of the workspace's clients. Only a surface of the workspace may call one; the start screen has nothing to act on. */
function workspaceClient<T extends object>(pick: (connection: Connection) => T): T {
    return forwarding(() => {
        const workspace = windowWorkspace();
        if (!workspace) {
            throw new Error('This acts on the open project, and the window shows the start screen');
        }
        return pick(workspace.connection);
    });
}

export const projectClient = workspaceClient((connection) => connection.projects);
export const drawingClient = workspaceClient((connection) => connection.drawings);
export const diagramClient = workspaceClient((connection) => connection.diagrams);

export function sessionClientFor(endpointId: string): SessionClient | null {
    return machineFor(endpointId)?.sessions ?? null;
}

export function chatClientFor(endpointId: string): ChatClient | null {
    return machineFor(endpointId)?.chats ?? null;
}

export function browserClientFor(endpointId: string): BrowserClient | null {
    return machineFor(endpointId)?.browsers ?? null;
}

export function deviceClientFor(endpointId: string): DeviceClient | null {
    return machineFor(endpointId)?.devices ?? null;
}

/* A machine whose row is gone keeps no clients. */
function prune(): void {
    const known = new Set(useEndpoints.getState().endpoints.map((endpoint) => endpoint.id));
    for (const endpointId of [...machines.keys()]) {
        if (!known.has(endpointId)) {
            dropMachine(endpointId);
        }
    }
}

/* Everything one machine held, for a row that is forgotten or a session that was revoked. */
export function dropMachine(endpointId: string): void {
    useChatTextSizes.getState().forgetMachine(endpointId);
    forgetMachinePanels(endpointId);
    const machine = machines.get(endpointId);
    machines.delete(endpointId);
    machine?.dispose();
}

/* The active machine's clients exist from the first frame. The attention, the plans and the sessions of that machine hang on them. */
export function startConnections(): () => void {
    activeMachine();
    const offEndpoints = useEndpoints.subscribe((state, before) => {
        if (state.endpoints !== before.endpoints) {
            prune();
        }
        if (state.activeId !== before.activeId) {
            activeMachine();
        }
    });
    const tellPreferences = (machine: Machine): void => machine.chats.setPreferences(preferencesFor(machine.endpointId));
    const offChatPreferences = useChatPreferences.subscribe((state, before) => {
        if (state.changedAt !== before.changedAt) {
            machines.forEach(tellPreferences);
        }
    });
    // An account for new agents that a machine turned off or removed is left out of what that machine is told.
    const offAccounts = useProviderAccountsStore.subscribe((state, before) => {
        for (const machine of machines.values()) {
            if (state.byScope[machine.endpointId] !== before.byScope[machine.endpointId]) {
                tellPreferences(machine);
            }
        }
    });
    return () => {
        offEndpoints();
        offChatPreferences();
        offAccounts();
    };
}
