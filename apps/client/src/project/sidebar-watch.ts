import {
    AgentStatusSchema,
    projectSidebarDrawn,
    projectSidebarViews,
    ProjectSidebarViewSchema,
    type AgentStatus,
    type FromMachine,
    type ProjectChangedEvent,
    type ProjectSidebarResult,
    type ProjectSidebarView,
    type ProjectSummaryEvent
} from '@ruimte/contracts';
import { DROP_GRACE_MS } from '@/machines/drop-grace';
import { machineLost } from '@/machines/machine-lost';
import { chatStop, sameStop, type NodeStop } from '@/state/node-stop';
import { waitDate } from '@/state/waiting-date';
import { knownWord } from '@/transport-api/known-word';
import { fireAndForget, type Transport } from '@/transport-api/transport';
import { machineAnswers } from '@/transport/features';

type AgentTurn = 'running';

export interface SidebarMachineSnapshot {
    projects: ProjectSidebarResult['projects'];
    statuses: Record<string, AgentStatus>;
    waitingSince: Record<string, number>;

    /* What a status leaves open: a terminal reads running while a shell sits at its prompt, so only a turn of an agent is here. */
    turns: Record<string, AgentTurn>;

    /* The chats whose last turn failed or stopped on a limit, which read idle. */
    stops: Record<string, NodeStop>;

    /* The turns a chat has done, or when the agent in a terminal last moved. */
    turnMarks: Record<string, number>;
    state: 'loading' | 'ready' | 'offline' | 'error';
}

type Part = 'projects' | 'sessions' | 'chats';

const ALL_PARTS: readonly Part[] = ['projects', 'sessions', 'chats'];

/* How often a machine from before `project.watch`, which cannot say when a project it does not hold changed, is read. */
const POLL_MS = 15_000;

export interface SidebarWatchOptions {
    /* Whether this page polls now. Every window draws a sidebar, and only the one with the focus has to. */
    polls?: () => boolean;
}

function focusedPage(): boolean {
    return typeof document === 'undefined' || document.hasFocus();
}

function statusKeyOf(part: Part): string | null {
    return part === 'sessions' ? 'terminal:' : part === 'chats' ? 'chat:' : null;
}

function sameValues<Value>(
    left: Readonly<Record<string, Value>>,
    right: Readonly<Record<string, Value>>,
    same: (one: Value | undefined, other: Value | undefined) => boolean = Object.is
): boolean {
    if (left === right) {
        return true;
    }
    const keys = Object.keys(left);
    return keys.length === Object.keys(right).length && keys.every((key) => same(left[key], right[key]));
}

function waitingAt(status: AgentStatus, requests: readonly { createdAt: number }[] = [], previous?: number, fallback?: number): number | null {
    if (status !== 'needs-you') {
        return null;
    }

    return waitDate(requests, previous, fallback);
}

function terminalTurn(agent: { status: string; live?: boolean } | null | undefined): AgentTurn | null {
    return agent?.live === true && agent.status === 'running' ? 'running' : null;
}

function chatTurn(info: { status: string }): AgentTurn | null {
    return info.status === 'running' ? 'running' : null;
}

/* `values` with `key` at `value`, or without it for null. */
function withEntry<Value>(values: Readonly<Record<string, Value>>, key: string, value: Value | null): Record<string, Value> {
    const { [key]: _before, ...rest } = values;

    return value === null ? rest : { ...rest, [key]: value };
}

type SidebarNode = ProjectSidebarView['nodes'][number];

const { kind: viewKind, nodes: viewNodes } = ProjectSidebarViewSchema.shape;
const SIDEBAR_NODE_KINDS = viewNodes.element.shape.kind.options;
const SIDEBAR_VIEW_KINDS = viewKind.options;

/* A node of a kind this version cannot open stays out of its view's row; a status it cannot read draws as none. */
function readableNode(node: FromMachine<SidebarNode>): SidebarNode | null {
    const kind = knownWord(SIDEBAR_NODE_KINDS, node.kind);

    return kind === null ? null : { ...node, kind, status: knownWord(AgentStatusSchema.options, node.status) ?? undefined };
}

/* A view of a newer kind is a row of kind `unknown`, as a view a project file names is. */
function readableViews(views: readonly FromMachine<ProjectSidebarView>[]): ProjectSidebarView[] {
    return views.map((row) => ({
        ...row,
        kind: knownWord(SIDEBAR_VIEW_KINDS, row.kind) ?? 'unknown',
        nodes: row.nodes.flatMap((node) => readableNode(node) ?? []),
        self: row.self === null ? null : readableNode(row.self)
    }));
}

function sameProjects(left: SidebarMachineSnapshot['projects'], right: SidebarMachineSnapshot['projects']): boolean {
    return (
        left === right ||
        (left.length === right.length && left.every((project, index) => project === right[index] || JSON.stringify(project) === JSON.stringify(right[index])))
    );
}

export class SidebarWatch {
    private snapshot: SidebarMachineSnapshot = { projects: [], statuses: {}, waitingSince: {}, turns: {}, stops: {}, turnMarks: {}, state: 'loading' };
    private readonly listeners = new Set<() => void>();
    private readonly off: (() => void)[];
    private interval: ReturnType<typeof setInterval> | null = null;
    private grace: ReturnType<typeof setTimeout> | null = null;
    // Whether the machine was asked to say when a project changed, on the link that is open now.
    private told = false;
    private readonly polls: () => boolean;
    private readonly queued = new Set<Part>();
    private disposed = false;
    private loading = false;
    private generation = 0;
    // The statuses an event set while a list was out, which are newer than that list.
    private touched = new Set<string>();

    private readonly transport: Transport;

    constructor(transport: Transport, { polls = focusedPage }: SidebarWatchOptions = {}) {
        this.transport = transport;
        this.polls = polls;
        this.off = [
            transport.subscribeStatus((status) => {
                this.generation++;
                this.queued.clear();
                this.told = false;
                this.syncWatch();
                if (status === 'open') {
                    this.stopGrace();
                    if (this.snapshot.state !== 'ready') {
                        this.set({ ...this.snapshot, state: 'loading' });
                    }
                    this.refresh();
                } else {
                    this.dropped();
                }
            }),
            transport.on('project.changed', (event) => this.changed(event)),
            transport.on('project.summary', (event) => this.summary(event)),
            transport.on('project.listChanged', () => this.queue(['projects'])),
            transport.on('session.list-changed', () => this.queue(['sessions'])),
            transport.on('session.status', ({ sessionId, agent }) =>
                this.status(
                    `terminal:${sessionId}`,
                    agent?.status ?? 'running',
                    terminalTurn(agent),
                    agent?.updatedAt ?? null,
                    null,
                    agent?.requests,
                    agent?.updatedAt
                )
            ),
            transport.on('session.exit', ({ sessionId }) => this.status(`terminal:${sessionId}`, 'exited', null, null, null)),
            transport.on('chat.status', ({ chatId, info }) =>
                this.status(`chat:${chatId}`, info.status, chatTurn(info), info.usage.turns, chatStop(info), info.requests)
            )
        ];
        this.syncWatch();
        this.refresh();
    }

    getSnapshot(): SidebarMachineSnapshot {
        return this.snapshot;
    }

    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    dispose(): void {
        this.disposed = true;
        this.off.forEach((off) => off());
        if (this.interval !== null) {
            clearInterval(this.interval);
        }
        this.stopGrace();
        if (this.told && this.transport.status === 'open') {
            fireAndForget('project.unwatch', this.transport.request('project.unwatch', {}));
        }
        this.listeners.clear();
    }

    /*
     * A project no client has open has no watcher of its own, so an edit from outside reaches no event unless
     * the machine is asked to watch every project. A machine from before that is read on a clock instead.
     */
    private syncWatch(): void {
        const open = this.transport.status === 'open';
        const pushed = open && machineAnswers(this.transport.connection, 'project.watch');
        if (pushed && !this.told) {
            this.told = true;
            fireAndForget('project.watch', this.transport.request('project.watch', {}));
        }
        if (open && !pushed) {
            this.interval ??= setInterval(() => {
                if (this.polls()) {
                    this.queue(['projects']);
                }
            }, POLL_MS);
        } else if (this.interval !== null) {
            clearInterval(this.interval);
            this.interval = null;
        }
    }

    refresh(): void {
        this.queue(ALL_PARTS);
    }

    /* A list that was read stays up through a blink until the grace is over, as the lost-machine screen does. */
    private dropped(): void {
        const connection = this.transport.connection;
        const blink = connection !== undefined && connection.attempts > 0 && !machineLost(connection);

        if (this.snapshot.state !== 'ready' || !blink) {
            this.stopGrace();
            this.set({ ...this.snapshot, state: 'offline' });
            return;
        }

        this.grace ??= setTimeout(() => {
            this.grace = null;
            this.set({ ...this.snapshot, state: 'offline' });
        }, DROP_GRACE_MS);
    }

    private stopGrace(): void {
        if (this.grace !== null) {
            clearTimeout(this.grace);
            this.grace = null;
        }
    }

    private status(
        key: string,
        word: FromMachine<AgentStatus>,
        turn: AgentTurn | null,
        mark: number | null,
        stop: NodeStop | null,
        requests?: readonly { createdAt: number }[],
        fallback?: number
    ): void {
        this.touched.add(key);
        const status = knownWord(AgentStatusSchema.options, word);
        const at = status === null ? null : waitingAt(status, requests, this.snapshot.waitingSince[key], fallback);

        if (
            this.snapshot.statuses[key] === (status ?? undefined) &&
            this.snapshot.waitingSince[key] === (at ?? undefined) &&
            this.snapshot.turns[key] === (turn ?? undefined) &&
            sameStop(this.snapshot.stops[key] ?? null, stop) &&
            this.snapshot.turnMarks[key] === (mark ?? undefined)
        ) {
            return;
        }

        this.set({
            ...this.snapshot,
            // A status of a newer machine draws as none, rather than as the last one this client could read.
            statuses: withEntry(this.snapshot.statuses, key, status),
            waitingSince: withEntry(this.snapshot.waitingSince, key, at),
            turns: withEntry(this.snapshot.turns, key, turn),
            stops: withEntry(this.snapshot.stops, key, stop),
            turnMarks: withEntry(this.snapshot.turnMarks, key, mark)
        });
    }

    /* The document comes along to a client that holds the project, so its rows come from it without asking. */
    private changed({ projectId, document }: ProjectChangedEvent): void {
        const known = this.snapshot.projects.some((project) => project.summary.projectId === projectId);
        if (!known || this.snapshot.state !== 'ready') {
            this.queue(['projects']);
            return;
        }
        const views = projectSidebarViews(document.views, document.shared ?? [], document.flags);
        const drawn = projectSidebarDrawn(document.views, document.shared ?? [], document.flags);
        this.set({
            ...this.snapshot,
            projects: this.snapshot.projects.map((project) => (project.summary.projectId === projectId ? { ...project, views, drawn } : project))
        });
    }

    /* Every other client gets the rows of a changed document here, from a machine that sends them. */
    private summary({ summary, views, drawn }: FromMachine<ProjectSummaryEvent>): void {
        const known = this.snapshot.projects.some((project) => project.summary.projectId === summary.projectId);
        // A closed project leaves the list and a new one joins it, which only the machine's list says in full.
        if (!known || summary.closedAt != null || this.snapshot.state !== 'ready') {
            this.queue(['projects']);
            return;
        }
        this.set({
            ...this.snapshot,
            projects: this.snapshot.projects.map((project) =>
                project.summary.projectId === summary.projectId
                    ? { ...project, summary, ...(views ? { views: readableViews(views), drawn: readableViews(drawn ?? []) } : {}) }
                    : project
            )
        });
    }

    private set(snapshot: SidebarMachineSnapshot): void {
        if (
            this.disposed ||
            (snapshot.state === this.snapshot.state &&
                sameValues(snapshot.statuses, this.snapshot.statuses) &&
                sameValues(snapshot.waitingSince, this.snapshot.waitingSince) &&
                sameValues(snapshot.turns, this.snapshot.turns) &&
                sameValues(snapshot.stops, this.snapshot.stops, (left, right) => sameStop(left ?? null, right ?? null)) &&
                sameValues(snapshot.turnMarks, this.snapshot.turnMarks) &&
                sameProjects(snapshot.projects, this.snapshot.projects))
        ) {
            return;
        }
        this.snapshot = snapshot;
        this.listeners.forEach((listener) => listener());
    }

    /*
     * Asked at once, in the turn of the event, so a list another client of the machine asks for in that
     * turn is one request (`ActiveTransport`). While a round is out the next one gathers and waits.
     */
    private queue(parts: readonly Part[]): void {
        if (this.disposed) {
            return;
        }
        if (this.transport.status !== 'open') {
            this.dropped();
            return;
        }
        // After a failed round the parts it lacked are not known to be current, so the next asks for all of them.
        for (const part of this.snapshot.state === 'error' ? ALL_PARTS : parts) {
            this.queued.add(part);
        }
        this.load();
    }

    private load(): void {
        if (this.disposed || this.loading || this.queued.size === 0 || this.transport.status !== 'open') {
            return;
        }
        const parts = [...this.queued];
        this.queued.clear();
        this.loading = true;
        this.touched = new Set();
        const generation = this.generation;
        const wants = (part: Part): boolean => parts.includes(part);
        void Promise.all([
            wants('projects') ? this.transport.request('project.sidebar', {}) : null,
            wants('sessions') ? this.transport.request('session.list', {}) : null,
            wants('chats') ? this.transport.request('chat.list', { omitCommands: true }) : null
        ])
            .then(([overview, sessions, chats]) => {
                if (this.disposed || generation !== this.generation) {
                    return;
                }
                const fetched: Record<string, AgentStatus> = {};
                const waitingSince: Record<string, number> = {};
                const turns: Record<string, AgentTurn> = {};
                const stops: Record<string, NodeStop> = {};
                const turnMarks: Record<string, number> = {};

                const remember = (
                    key: string,
                    word: FromMachine<AgentStatus>,
                    turn: AgentTurn | null,
                    mark: number | null,
                    stop: NodeStop | null,
                    requests?: readonly { createdAt: number }[],
                    fallback?: number
                ): void => {
                    const status = knownWord(AgentStatusSchema.options, word);

                    if (this.touched.has(key) || status === null) {
                        return;
                    }

                    fetched[key] = status;
                    const at = waitingAt(status, requests, this.snapshot.waitingSince[key], fallback);

                    if (at !== null) {
                        waitingSince[key] = at;
                    }

                    if (turn !== null) {
                        turns[key] = turn;
                    }

                    if (stop !== null) {
                        stops[key] = stop;
                    }

                    if (mark !== null) {
                        turnMarks[key] = mark;
                    }
                };

                for (const session of sessions?.sessions ?? []) {
                    remember(
                        `terminal:${session.sessionId}`,
                        session.agent?.live || session.agent?.status === 'exited' ? session.agent.status : session.exited ? 'error' : 'running',
                        terminalTurn(session.agent),
                        session.agent?.updatedAt ?? null,
                        null,
                        session.agent?.requests,
                        session.agent?.updatedAt
                    );
                }
                for (const chat of chats?.chats ?? []) {
                    remember(`chat:${chat.chatId}`, chat.status, chatTurn(chat), chat.usage.turns, chatStop(chat), chat.requests);
                }
                const replaced = parts.map(statusKeyOf).filter((prefix): prefix is string => prefix !== null);
                // A list replaces every status of its kind, except one an event set while the list was out.
                const keptOf = <Value>(values: Readonly<Record<string, Value>>): Record<string, Value> =>
                    Object.fromEntries(Object.entries(values).filter(([key]) => this.touched.has(key) || !replaced.some((prefix) => key.startsWith(prefix))));

                this.set({
                    projects:
                        overview?.projects.map((project) => ({
                            summary: project.summary,
                            views: project.views === null ? null : readableViews(project.views),
                            drawn: readableViews(project.drawn ?? [])
                        })) ?? this.snapshot.projects,
                    statuses: { ...fetched, ...keptOf(this.snapshot.statuses) },
                    waitingSince: { ...waitingSince, ...keptOf(this.snapshot.waitingSince) },
                    turns: { ...turns, ...keptOf(this.snapshot.turns) },
                    stops: { ...stops, ...keptOf(this.snapshot.stops) },
                    turnMarks: { ...turnMarks, ...keptOf(this.snapshot.turnMarks) },
                    state: 'ready'
                });
            })
            .catch(() => {
                if (generation !== this.generation) {
                    return;
                }
                if (this.transport.status === 'open') {
                    this.set({ ...this.snapshot, state: 'error' });
                } else {
                    this.dropped();
                }
            })
            .finally(() => {
                this.loading = false;
                this.load();
            });
    }
}
