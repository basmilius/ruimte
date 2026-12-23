import { relative, resolve, sep } from 'node:path';
import { isWithin } from '@adecore/utils/path';
import {
    EXTENSION_PROJECT_EVENTS,
    extensionViewInfo,
    isHiddenView,
    refDifferences,
    type ExtensionProjectEvent,
    type LaunchStatus,
    type ProjectView,
    type RoutineRun
} from '@ruimte/contracts';
import type { NodeInfo, ProjectEvents, ViewInfo } from '../../../../packages/extension/project';
import type { ServerEvents } from '../../../../packages/extension/server';
import type { ArtifactPublished } from '../artifacts/artifact-store.ts';
import { bestEffort } from '../best-effort.ts';
import { ClientSinks } from '../client-sinks.ts';
import type { GitStatusWatcher } from '../git/status-watcher.ts';
import type { SessionEvent, SessionSink } from '../wire.ts';
import type { ExtensionHost } from './extension-host.ts';
import { canvasesOf, nodeInfosOf } from './node-info.ts';
import { readingOfChat, readingOfTerminal, type AgentReading } from './project-agents.ts';
import type { TerminalExit } from './terminal-exits.ts';

/* One event a client follows for one extension, in one project. */
export interface ClientWatch {
    id: string;
    projectId: string;
    event: ExtensionProjectEvent;
}

interface ProjectEventsDeps {
    host: Pick<ExtensionHost, 'follows' | 'forwardEvent' | 'calls'>;
    /* The project a chat, a terminal or a node is in. */
    projectOfNode(nodeId: string): string | null;
    folderOf(projectId: string): string | null;
    openProjects(): Iterable<string>;
    /* The clients that have a project open, the only ones told what happens in it. */
    holdersOf(projectId: string): readonly string[];
    git(): Pick<GitStatusWatcher, 'subscribe' | 'watch' | 'unwatch'>;
}

type EventPayload<Name extends ExtensionProjectEvent> = Omit<ServerEvents[Name], 'project'>;

type TurnEnd = ProjectEvents['chat.turnFinished']['end'];

// By the state of a turn item; one that still runs has no end.
const TURN_ENDS: Readonly<Record<string, TurnEnd | undefined>> = { done: 'done', aborted: 'stopped', error: 'failed' };

const STOPPED: AgentReading = { status: 'stopped', activity: null };

// The name this holds its git watches under, beside the clients that watch a status panel.
const GIT_WATCHER = 'extension-events';

function keyOf({ id, projectId, event }: ClientWatch): string {
    return JSON.stringify([id, projectId, event]);
}

/*
 * What happens in the projects of this machine, as `ProjectEvents` tells it, one mapping for both sides: `server/` hears it
 * through the host and a client through the events it asked for with `extension.watch`.
 */
export class ExtensionProjectEvents {
    private readonly deps: ProjectEventsDeps;
    private readonly watches = new Map<string, Map<string, ClientWatch>>();
    private readonly sinks = new ClientSinks((clientId) => this.detachAll(clientId));
    private readonly agents = new Map<string, { projectId: string; reading: AgentReading }>();
    private readonly turns = new Map<string, string | null>();
    private readonly settled = new Map<string, { id: string; end: TurnEnd }>();
    // The folder followed for each project whose git someone follows.
    private readonly repositories = new Map<string, string>();
    private gitHeard = false;

    constructor(deps: ProjectEventsDeps) {
        this.deps = deps;
    }

    subscribe(clientId: string, sink: SessionSink): () => void {
        return this.sinks.subscribe(clientId, sink);
    }

    /* Follows an event for a client's extension, refused without the permission the event takes. */
    async watch(clientId: string, watch: ClientWatch): Promise<void> {
        await this.assertAllowed(watch);

        const held = this.watches.get(clientId) ?? new Map<string, ClientWatch>();

        held.set(keyOf(watch), watch);
        this.watches.set(clientId, held);
        this.followGit();
    }

    unwatch(clientId: string, watch: ClientWatch): void {
        this.watches.get(clientId)?.delete(keyOf(watch));
        this.followGit();
    }

    detachAll(clientId: string): void {
        this.watches.delete(clientId);
        this.followGit();
    }

    /* An extension was changed, turned off or removed: what a client follows for it goes once it may no longer. */
    async extensionChanged(id: string): Promise<void> {
        for (const held of this.watches.values()) {
            for (const [key, watch] of held) {
                if (
                    watch.id === id &&
                    !(await this.assertAllowed(watch).then(
                        () => true,
                        () => false
                    ))
                ) {
                    held.delete(key);
                }
            }
        }

        this.followGit();
    }

    private async assertAllowed({ id, event }: ClientWatch): Promise<void> {
        const permission = EXTENSION_PROJECT_EVENTS[event].client;

        if (permission !== null) {
            await this.deps.host.calls.requirePermission(id, permission);
        }
    }

    /* `only` names the one extension an event about its own doing is for. */
    emit<Name extends ExtensionProjectEvent>(name: Name, projectId: string, payload: EventPayload<Name>, only?: string): void {
        this.deps.host.forwardEvent(name, { ...payload, project: 'project' in payload ? payload.project : { id: projectId } }, only);

        // Judged per event rather than as a watch comes in: a client sends its watches on a fresh socket before it holds its project.
        const holders = this.watches.size === 0 ? [] : this.deps.holdersOf(projectId);

        for (const [clientId, held] of this.watches) {
            for (const watch of held.values()) {
                if (holders.includes(clientId) && watch.event === name && watch.projectId === projectId && (only === undefined || watch.id === only)) {
                    this.sinks.to(clientId, { event: 'extension.projectEvent', payload: { id: watch.id, projectId, name, payload: { ...payload } } });
                }
            }
        }
    }

    /* For `chats.observe()`: a thread that moved, and from its info the status and the end of a turn. */
    chatEvent(event: SessionEvent): void {
        if (event.event !== 'chat.event') {
            return;
        }

        const { chatId, event: change, seq } = event.payload;
        const projectId = this.deps.projectOfNode(chatId);

        if (projectId === null) {
            return;
        }

        const heard = chatChangeOf(change);

        // An event the chat's log did not number is left out, since no `since` reaches it.
        if (seq !== undefined && heard !== null) {
            this.emit('chat.event', projectId, { chat: { id: chatId }, seq, ...heard });
        }

        if (change.type !== 'info' && change.type !== 'reset') {
            if (change.type === 'item') {
                this.turnSettled(chatId, change.item);
            }

            return;
        }

        const { activeTurnId } = change.info;
        const turn = this.turns.get(chatId) ?? null;

        this.turns.set(chatId, activeTurnId);

        // A hidden agent of another one is in no list a person or an extension sees.
        if (change.info.hidden !== true) {
            this.agentStatus(projectId, chatId, readingOfChat(change.info));
        }

        // The turn in flight ended, which waiting on a person does not do: it keeps its turn until it goes on.
        if (turn !== null && turn !== activeTurnId) {
            const settled = this.settled.get(chatId);

            // A thread that was cleared under its turn says nothing of how it ended, which is a stop.
            this.emit('chat.turnFinished', projectId, {
                chat: { id: chatId },
                turn: { id: turn },
                end: settled?.id === turn ? settled.end : 'stopped'
            });
            this.settled.delete(chatId);
        }
    }

    /* How a turn ended stands on its own item, which the chat sends before the info that says no turn runs. */
    private turnSettled(chatId: string, item: { kind?: unknown; id?: unknown; state?: unknown } | undefined): void {
        const end = item?.kind === 'turn' && typeof item.state === 'string' ? TURN_ENDS[item.state] : undefined;

        if (end !== undefined && item?.id === this.turns.get(chatId)) {
            this.settled.set(chatId, { id: item?.id as string, end });
        }
    }

    /* For `sessions.observe()`. */
    sessionEvent(event: SessionEvent): void {
        if (event.event !== 'session.status') {
            return;
        }

        const { sessionId, agent } = event.payload;
        const projectId = this.deps.projectOfNode(sessionId);

        if (projectId !== null) {
            this.agentStatus(projectId, sessionId, readingOfTerminal(agent) ?? STOPPED);
        }
    }

    /*
     * Only a change of the words an extension reads; a chat says far more about itself than that. One that is stopped when it
     * is first heard of changed nothing, such as a chat read back from disk or a shell whose agent left before.
     */
    private agentStatus(projectId: string, nodeId: string, reading: AgentReading): void {
        const known = this.agents.get(nodeId)?.reading ?? STOPPED;

        if (known.status === reading.status && known.activity === reading.activity) {
            return;
        }

        this.agents.set(nodeId, { projectId, reading });
        this.emit('agent.status', projectId, { node: { id: nodeId }, ...reading });
    }

    /* A node that closed keeps nothing here, and its agent says so last. Its project may no longer know it by then. */
    forget(nodeId: string): void {
        const known = this.agents.get(nodeId);

        if (known !== undefined) {
            this.agentStatus(known.projectId, nodeId, STOPPED);
        }

        this.agents.delete(nodeId);
        this.turns.delete(nodeId);
        this.settled.delete(nodeId);
    }

    terminalExited({ extension, projectId, nodeId, exitCode }: TerminalExit): void {
        this.emit('terminal.exited', projectId, { terminal: { id: nodeId }, exitCode }, extension);
    }

    /* Not the session it runs in nor where: its output is `launches.read`'s to give. */
    launchStatus({ projectId, launchId, state, exitCode }: LaunchStatus): void {
        this.emit('launch.status', projectId, { launch: { id: launchId }, state, exitCode });
    }

    routineEnded({ projectId, routineId, runId, state }: RoutineRun): void {
        if (state === 'done' || state === 'failed') {
            this.emit('routine.finished', projectId, { routine: { id: routineId }, runId, state });
        }
    }

    artifactPublished({ projectId, artifactId, versionId }: ArtifactPublished): void {
        this.emit('artifact.published', projectId, { artifact: { id: artifactId }, version: { id: versionId } });
    }

    /* The views of a project went from one document to the next, by a save, a tool or an edit from outside. */
    viewsChanged(projectId: string, before: readonly ProjectView[], after: readonly ProjectView[]): void {
        const names = ['node.added', 'node.changed', 'node.removed', 'view.added', 'view.changed', 'view.removed'] as const;

        // A save comes with every drag, so nothing is compared while nobody follows it.
        if (!names.some((name) => this.deps.host.follows(name))) {
            return;
        }

        const views = refDifferences(placed(before), placed(after));
        const nodes = refDifferences(nodesOf(before), nodesOf(after));

        views.added.forEach((view) => this.emit('view.added', projectId, { view }));
        views.changed.forEach((view) => this.emit('view.changed', projectId, { view }));
        nodes.added.forEach((node) => this.emit('node.added', projectId, { node }));
        nodes.changed.forEach((node) => this.emit('node.changed', projectId, { node }));
        nodes.removed.forEach(({ id }) => this.emit('node.removed', projectId, { node: { id } }));
        views.removed.forEach(({ id }) => this.emit('view.removed', projectId, { view: { id } }));
    }

    projectOpened(project: { id: string; name: string; folder: string }): void {
        this.emit('project.opened', project.id, { project });
        this.followGit();
    }

    projectClosed(projectId: string): void {
        this.emit('project.closed', projectId, {});
        this.followGit();
    }

    /*
     * Watches the repository of each open project while an extension follows `git.changed` there, and lets go of the rest. A
     * watch costs a status run per change, so nothing is watched for nobody.
     */
    followGit(): void {
        const wanted = new Map<string, string>();
        const everywhere = this.deps.host.follows('git.changed');

        for (const projectId of this.deps.openProjects()) {
            const folder = this.deps.folderOf(projectId);

            if (folder !== null && (everywhere || this.watchesGitOf(projectId))) {
                wanted.set(projectId, resolve(folder));
            }
        }

        if (wanted.size === 0 && this.repositories.size === 0) {
            return;
        }

        const git = this.deps.git();

        if (!this.gitHeard) {
            this.gitHeard = true;
            git.subscribe(GIT_WATCHER, (event) => this.gitEvent(event));
        }

        for (const [projectId, folder] of this.repositories) {
            if (wanted.get(projectId) !== folder) {
                this.repositories.delete(projectId);
                git.unwatch(GIT_WATCHER, folder);
            }
        }

        for (const [projectId, folder] of wanted) {
            if (!this.repositories.has(projectId)) {
                this.repositories.set(projectId, folder);
                void bestEffort(
                    'Following git for an extension',
                    git.watch(GIT_WATCHER, folder).catch((e: unknown) => {
                        // Not followed after all, so the next time someone starts to follow or a project opens it is tried again.
                        if (this.repositories.get(projectId) === folder) {
                            this.repositories.delete(projectId);
                        }

                        throw e;
                    })
                );
            }
        }
    }

    private watchesGitOf(projectId: string): boolean {
        return [...this.watches.values()].some((held) => [...held.values()].some((watch) => watch.event === 'git.changed' && watch.projectId === projectId));
    }

    private gitEvent(event: SessionEvent): void {
        if (event.event !== 'git.changed') {
            return;
        }

        const { cwd, changedPaths } = event.payload;

        for (const [projectId, folder] of this.repositories) {
            if (folder === cwd) {
                // A repository above the project folder changes outside it as well, which is no path of the project.
                const paths = changedPaths?.filter((path) => isWithin(folder, path)).map((path) => relative(folder, path).split(sep).join('/')) ?? null;

                this.emit('git.changed', projectId, { paths: paths === null || paths.length === 0 ? null : paths });
            }
        }
    }
}

function placed(views: readonly ProjectView[]): ViewInfo[] {
    return views.filter((view) => !isHiddenView(view)).map(extensionViewInfo);
}

function nodesOf(views: readonly ProjectView[]): NodeInfo[] {
    return canvasesOf({ views: [...views] }).flatMap(nodeInfosOf);
}

/* What changed in a chat, never what was said: that is `chats.read`'s to give. */
function chatChangeOf(event: { type: string; item?: { id?: unknown }; itemId?: unknown }): Pick<ProjectEvents['chat.event'], 'change' | 'item'> | null {
    switch (event.type) {
        case 'item':
            return { change: 'item', item: typeof event.item?.id === 'string' ? event.item.id : null };
        case 'delta':
            return { change: 'text', item: typeof event.itemId === 'string' ? event.itemId : null };
        case 'info':
        case 'reset':
            return { change: event.type, item: null };
        default:
            return null;
    }
}
