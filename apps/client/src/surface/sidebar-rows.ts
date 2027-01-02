import type { StatusWord } from '@adecore/agents-react/chat';
import type {
    AgentKind,
    AgentStatus,
    CanvasNodeKind,
    NodeTitleSource,
    ProcessAlert,
    ProjectIconChoice,
    ProjectSummary,
    ProjectViewKind,
    Task,
    ViewImage
} from '@ruimte/contracts';
import i18next from 'i18next';
import type { NodeSort, NodeSortThen } from '@/canvas-model/node-sort';
import type { AgentWork } from '@/state/agent-work';
import type { ChildWait } from '@/state/delegation';
import type { NodeStop } from '@/state/node-stop';
import { compareSince, compareWaits, type WaitDetails } from '@/state/waiting';
import { sortNodes } from './sidebar-node-sort';
import type { RoutineRunRef, SidebarTarget } from './sidebar-target';

export interface SidebarRun extends RoutineRunRef {
    /* Whether an agent runs it, whose questions are answered on its row; a command or a launch has no chat. */
    answers: boolean;
    /* Why it failed, in the machine's words. */
    error: string | null;
}

export interface SidebarAlert extends ProcessAlert {
    /* The agent it is about, on a row that speaks for several. */
    agent?: string;
}

export interface SidebarNode {
    id: string;
    title: string;
    titleSource?: NodeTitleSource;
    kind: CanvasNodeKind;
    /* The CLI behind a chat or an agent terminal, whose mark the row wears instead of the kind's. */
    provider: AgentKind | null;
    /* The machine it runs on, which for a node made to run elsewhere is not that of its project. */
    endpointId?: string;
    /* The run of a routine this row is, whose chat stands in no view. */
    run?: SidebarRun;
    status: AgentStatus | null;
    wait?: WaitDetails;
    /* What its agent works on, which `running` alone does not say of a terminal. */
    work?: AgentWork | null;
    /* A child agent it delegated to that waits on a person or on a limit. */
    childWait?: ChildWait | null;
    /* A chat with something typed and never sent. */
    draft: boolean;
    /* What the machine warns of about the processes of this node. */
    alerts?: readonly SidebarAlert[];
    /* Since when its machine heard nothing from an agent in the middle of a turn. */
    silentSince?: number | null;
    /* Its turn ended while nobody was looking, and nobody has looked since. */
    finished?: boolean;
    /* What its last turn stopped on, which outranks `finished` and stays until the next turn. */
    stop?: NodeStop | null;
    /* The task another agent opened it with. */
    task?: Task | null;
    /* When a person's snooze runs out, while it holds: the node waits outside "Needs you" until then. */
    snoozedUntil?: number | null;
    /* When it last changed for a person, on its machine's clock; null where the machine keeps none. */
    activity?: number | null;
    /* The design this row is one chat of, which has no name or menu of a node to offer. */
    chatOf?: string;
    /* A design in a project of another window, which the wire lists as the chat it holds. */
    design?: boolean;
    /* The chats of a design with several, which this one row speaks for; each waits under "Needs you" by itself. */
    chats?: SidebarNode[];
}

export interface SidebarView {
    id: string;
    /* Empty for a separator, which is a bare line with nothing on it; a subheader is its text alone. */
    name: string;
    titleSource?: NodeTitleSource;
    kind: ProjectViewKind;
    /* What a person picked for it, which outranks the mark of its kind. */
    icon: ProjectIconChoice | null;
    /* The image a person gave it, which outranks `icon` and leaves it for when the image goes. */
    image?: ViewImage;
    /* The CLI a chat or terminal view runs, the way a node carries one. */
    provider: AgentKind | null;
    /* A file view's file, whose own name gives the row its icon. Null for every other kind. */
    path: string | null;
    /* Whether this view lives in the shared file, which is the one a team commits. */
    shared: boolean;
    /* The flag this person put on it, as a node accent name. */
    flag?: string;
    /* What sits on the canvas. A view that is not a canvas lists nothing: it is one node itself. */
    nodes: SidebarNode[];
    /* The node a standalone view is, so its row carries the status and the draft dot of that node. */
    self: SidebarNode | null;
    /* A chat nobody wrote in yet, which has no row until its first message, even while it is on screen. */
    hidden?: boolean;
    /* The extension that draws this chat itself: no row in the list, but a question of it waits under "Needs you". */
    drawnBy?: string;
    /* An extension's view, which opens though its kind is `unknown`. */
    extension?: boolean;
    /* The sub-agents of a chat, listed under it; absent while it has none or a person keeps them out of the list. */
    subagents?: SidebarSubagent[];
    /* Folded by hand, since a chat lists its sub-agents from the moment it has any. */
    subagentsFolded?: boolean;
}

export interface SidebarSubagent {
    toolUseId: string;
    /* Empty when its chat never named it. */
    title: string;
    word: StatusWord;
    /* What it waits on, or an agent it started itself, which has no row. */
    wait: ChildWait | null;
}

export interface SidebarViewRow {
    target?: SidebarTarget;
    type: 'view';
    rowId: string;
    view: SidebarView;
    /* Where the view sits in the project's list, which is what a drop between two rows writes back. */
    index: number;
    active: boolean;
    /* Standing in a cell beside the focused one: not active, but not closed either. */
    beside: boolean;
    expandable: boolean;
    expanded: boolean;
    /* The heaviest status of the nodes it holds, so a folded canvas still says something is up. */
    status: AgentStatus | null;
    /* A standalone chat with an unsent prompt; a canvas keeps that dot on the node's own row. */
    draft: boolean;
    /* A separator with a heading right under it, which gives up the room under its line. */
    headingBelow: boolean;
}

export interface SidebarNodeRow {
    target?: SidebarTarget;
    type: 'node';
    rowId: string;
    node: SidebarNode;
    viewId: string;
    /* Where the node lives, named only on a row that stands outside its own view. */
    viewName: string | null;
    /* The node is the view itself (a chat view), so naming the view beside it would say the title twice. */
    ownView?: boolean;
}

/* The view a row names beside its node, if it says anything the node's own title does not. */
export function viewNameOf(row: SidebarNodeRow): string | null {
    return row.ownView === true ? null : row.viewName;
}

export interface SidebarSubagentRow {
    target?: SidebarTarget;
    type: 'subagent';
    rowId: string;
    subagent: SidebarSubagent;
    viewId: string;
}

export type SidebarRow = SidebarViewRow | SidebarNodeRow | SidebarSubagentRow;

/* One project's share of "Needs you", under a heading with its name. */
interface SidebarWaitingGroup {
    key: string;
    /* Null while the project on screen is the only one waiting. */
    label: string | null;
    rows: SidebarRow[];
}

export interface SidebarSection {
    group?: SidebarGroup;
    id: string;
    kind: 'needs-you' | 'views';
    /* Null for the list of views, which is the only list of its kind and needs no heading. */
    label: string | null;
    /* The routine runs of a project that wait on a person, between its heading and its views. Apart from `rows`, since they are no views and stay while the project is folded. */
    runs?: SidebarNodeRow[];
    rows: SidebarRow[];
    /* How "Needs you" splits its rows over projects, in the order they are drawn. Absent on the list of views. */
    waiting?: SidebarWaitingGroup[];
    /* How many views the list holds, which is the gap a drop under the last row lands in. */
    viewCount: number;
}

export interface SidebarProject {
    /* In project order, which is the order of the file, so every machine reads the same list. */
    views: SidebarView[];
    activeViewId: string | null;
    /* Every view the grid has on screen, the active one among them. */
    openViewIds: readonly string[];
    /* The chats an extension draws in a project of another window, which the machine sends apart from `views`. */
    drawn?: SidebarView[];
    /* The runs of its routines that go on or failed unseen. They stand in no view: "Needs you" and the attention queue show them, and one that waits stands under its project too. */
    runs?: SidebarNode[];
}

/* How the nodes under an open canvas are listed; absent keeps the canvas order. */
interface SidebarNodeOrder {
    sort: NodeSort;
    then: NodeSortThen;

    /* The position of each node row while the pointer is in the sidebar, which holds them there. */
    held?: NodePositions;
}

/* By the id of the section and then of the node, since two machines can list one project with the same node ids. */
export type NodePositions = ReadonlyMap<string, ReadonlyMap<string, number>>;

export function nodePositions(sections: readonly SidebarSection[]): NodePositions {
    return new Map(
        sections
            .filter((section) => section.kind === 'views')
            .map((section) => [section.id, new Map(section.rows.filter((row) => row.type === 'node').map((row, index) => [row.node.id, index]))])
    );
}

interface SidebarInput {
    project: SidebarProject;
    expandedIds: ReadonlySet<string>;
    order?: SidebarNodeOrder;
}

/* Groups, notes and drawings are frames, paper and files; the list is about what runs. */
const SESSION_KINDS = ['terminal', 'chat', 'browser', 'device', 'design'] as const;
export type SessionKind = (typeof SESSION_KINDS)[number];

export function isSessionKind(kind: CanvasNodeKind): kind is SessionKind {
    return (SESSION_KINDS as readonly string[]).includes(kind);
}

const WEIGHT: Record<AgentStatus, number> = { 'needs-you': 3, error: 2, exited: 2, running: 1, idle: 0 };

export function heaviestStatus(nodes: readonly Pick<SidebarNode, 'status'>[]): AgentStatus | null {
    return nodes.reduce<AgentStatus | null>((heaviest, node) => {
        if (!node.status) {
            return heaviest;
        }
        return heaviest === null || WEIGHT[node.status] > WEIGHT[heaviest] ? node.status : heaviest;
    }, null);
}

/* A turn speaks for a folded canvas before sub-agents that go on alone, and those before commands left running. */
export function heaviestWork(nodes: readonly SidebarNode[]): AgentWork | null {
    for (const work of ['turn', 'delegating', 'background', 'held'] as const) {
        if (nodes.some((node) => node.work === work)) {
            return work;
        }
    }
    return null;
}

/* The warnings of the nodes a row speaks for, each naming its own. */
export function alertsAmong(nodes: readonly SidebarNode[]): SidebarAlert[] {
    return nodes.flatMap((node) => (node.alerts ?? []).map((alert) => ({ ...alert, agent: node.title || undefined })));
}

/* The `aria-describedby` of a row, whose mark writes out its warnings under `alertsId`. */
export function describedByAlerts({ alerts }: Pick<SidebarNode, 'alerts'>, alertsId: string): string | undefined {
    return alerts !== undefined && alerts.length > 0 ? alertsId : undefined;
}

/* One state for a design's chats: what waits on a person first, then a problem, then work, and only then a turn that ended unseen. */
export function withChats(own: SidebarNode, chats: SidebarNode[]): SidebarNode {
    const waiting = chats.filter((chat) => chat.status === 'needs-you');
    const awake = waiting.filter((chat) => !chat.snoozedUntil);
    const status = heaviestStatus(chats);
    const work = heaviestWork(chats);
    const stopped = chats.find((chat) => chat.stop?.state === 'failed') ?? chats.find((chat) => chat.stop);

    return {
        ...own,
        status,
        work,
        wait: (awake[0] ?? waiting[0])?.wait,
        childWait: chats.find((chat) => chat.childWait)?.childWait ?? null,
        draft: chats.some((chat) => chat.draft),
        alerts: alertsAmong(chats),
        silentSince: chats.find((chat) => typeof chat.silentSince === 'number')?.silentSince ?? null,
        finished: work === null && status !== 'needs-you' && chats.some((chat) => chat.finished),
        stop: stopped?.stop ?? null,
        snoozedUntil: awake.length === 0 ? (waiting[0]?.snoozedUntil ?? null) : null,
        chats
    };
}

/* The chat a snooze on this row puts aside: of a design, the one that waits. */
export function snoozeTargetOf(node: SidebarNode): string {
    return node.chats?.find(waitsOnYou)?.id ?? node.chats?.find((chat) => chat.status === 'needs-you')?.id ?? node.id;
}

/* An agent or a routine run of a project, each on its own: every chat of a design, and what the list of views leaves out. */
export interface ProjectAgent {
    node: SidebarNode;
    /* Null for a routine run, which stands in no view. */
    view: SidebarView | null;
    ownView: boolean;
}

export function agentsIn(project: SidebarProject): ProjectAgent[] {
    const agents: ProjectAgent[] = [...project.views, ...(project.drawn ?? [])].flatMap((view) =>
        [...view.nodes, ...(view.self ? [view.self] : [])].flatMap((holder) =>
            (holder.chats ?? [holder]).map((node) => ({ node, view, ownView: holder === view.self && node.title === view.name }))
        )
    );
    const listed = idsOf(agents);

    return [...agents, ...(project.runs ?? []).filter((node) => !listed.has(node.id)).map((node) => ({ node, view: null, ownView: false }))];
}

export function idsOf(agents: readonly ProjectAgent[]): ReadonlySet<string> {
    return new Set(agents.map(({ node }) => node.id));
}

/* Whether a node waits on a person, put aside or not. `listed` are the ids of every agent of its project. */
export function waitsForPerson(node: SidebarNode, listed: ReadonlySet<string>): boolean {
    return node.status === 'needs-you' || waitsThroughChild(node, listed);
}

function waitsOnYou(node: SidebarNode): boolean {
    return node.status === 'needs-you' && !node.snoozedUntil;
}

/* The routine runs the count of a project holds, the one that waits longest first. */
export function waitingRuns(project: SidebarProject): SidebarNode[] {
    return agentsIn(project)
        .filter(({ node, view }) => view === null && waitsOnYou(node))
        .map(({ node }) => node)
        .sort((before, next) => compareSince(before.wait?.since ?? Infinity, next.wait?.since ?? Infinity));
}

/* A sub-agent in no view (a hidden agent) has no row of its own, so its parent waits under "Needs you" in its place, as the count holds it. */
function waitsThroughChild(node: SidebarNode, listed: ReadonlySet<string>): boolean {
    return node.childWait?.kind === 'needs-you' && !listed.has(node.childWait.task.childId);
}

/* A parent that waits through its sub-agent is dated by when the sub-agent began to wait. */
export function waitOf(node: SidebarNode): Pick<WaitDetails, 'kind' | 'since'> | undefined {
    if (node.status !== 'needs-you' && node.childWait?.kind === 'needs-you') {
        return { kind: 'waiting', since: node.childWait.since };
    }

    return node.wait;
}

/* What waits for you first, then the views in project order, with the nodes of an open canvas under it. */
export function buildSidebar({ project, expandedIds, order }: SidebarInput, listId = 'views'): SidebarSection[] {
    const sections: SidebarSection[] = [];
    const agents = agentsIn(project);
    const listed = idsOf(agents);
    const waiting = agents
        .filter(({ node, view }) => (!view?.hidden || view.drawnBy !== undefined) && !node.snoozedUntil && waitsForPerson(node, listed))
        .map(({ node, view, ownView }): SidebarNodeRow => ({
            type: 'node',
            rowId: `needs:${node.id}`,
            node,
            viewId: view?.id ?? '',
            viewName: view?.name ?? null,
            ...(ownView ? { ownView } : {})
        }));

    if (waiting.length > 0) {
        waiting.sort((before, next) => compareWaits(waitOf(before.node), waitOf(next.node)));
        sections.push(needsYou([{ key: 'current', label: null, rows: waiting }]));
    }

    const rows: SidebarRow[] = [];
    for (const [index, view] of project.views.entries()) {
        // Skipped rather than left out of the list, so every other row keeps its index in the file.
        if (view.hidden) {
            continue;
        }
        const subagents = view.subagents ?? [];
        const expandable = subagents.length > 0 || (view.kind === 'canvas' && view.nodes.length > 0);
        const expanded = expandable && (view.kind === 'canvas' ? expandedIds.has(view.id) : view.subagentsFolded !== true);
        rows.push({
            type: 'view',
            rowId: `view:${view.id}`,
            view,
            index,
            active: view.id === project.activeViewId,
            beside: view.id !== project.activeViewId && project.openViewIds.includes(view.id),
            expandable,
            expanded,
            status: view.self ? view.self.status : heaviestStatus(view.nodes),
            draft: view.self?.draft ?? false,
            headingBelow: view.kind === 'separator' && project.views.slice(index + 1).find((next) => !next.hidden)?.kind === 'subheader'
        });
        if (!expanded) {
            continue;
        }
        for (const node of order ? sortNodes(view.nodes, order.sort, order.then, order.held?.get(listId)) : view.nodes) {
            rows.push({ type: 'node', rowId: `node:${view.id}:${node.id}`, node, viewId: view.id, viewName: null });
        }
        for (const subagent of subagents) {
            rows.push({ type: 'subagent', rowId: `subagent:${view.id}:${subagent.toolUseId}`, subagent, viewId: view.id });
        }
    }
    sections.push({ id: listId, kind: 'views', label: null, rows, viewCount: project.views.length });
    return sections;
}

/* The gap a dragged row would land in: above the row whose top half the pointer is in, and under the
   last one the end of the list. A row's index counts the views the list hides, so the end is too. */
export function gapIndex(rows: readonly { index: number; middle: number }[], y: number, viewCount: number): number {
    return rows.find((row) => y < row.middle)?.index ?? viewCount;
}

/* The ids in the order the eye reads them, which is the order Up and Down have to walk. */
export function rowOrder(sections: readonly SidebarSection[]): string[] {
    return sections.flatMap((section) => [
        ...(section.group ? [`project:${section.id}`] : []),
        ...(section.runs ?? []).map((row) => row.rowId),
        ...section.rows.map((row) => row.rowId)
    ]);
}

/* The row an arrow key lands on. Without a row to move from, Down starts at the top and Up at the
   bottom; at either end it stays put, so a held key never wraps around behind your back. */
export function rowAfterArrow(order: string[], current: string | null, delta: -1 | 1): string | null {
    if (order.length === 0) {
        return null;
    }
    const at = current === null ? -1 : order.indexOf(current);
    if (at === -1) {
        return delta === 1 ? order[0] : order[order.length - 1];
    }
    return order[Math.min(order.length - 1, Math.max(0, at + delta))];
}

/* The row that takes the place of one that went: the first row after it that is still listed, or else the last one before it. */
export function rowInPlaceOf(gone: string, before: readonly string[], now: readonly string[]): string | null {
    const at = before.indexOf(gone);
    if (at === -1) {
        return now[0] ?? null;
    }
    const listed = new Set(now);
    return before.slice(at + 1).find((id) => listed.has(id)) ?? before.slice(0, at).findLast((id) => listed.has(id)) ?? now[0] ?? null;
}

export interface SidebarGroup {
    key: string;
    endpointId: string;
    summary: ProjectSummary;
    machineLabel: string;
    project: SidebarProject;
    active: boolean;
    collapsed: boolean;
    expandedIds: ReadonlySet<string>;
    state: 'ready' | 'loading' | 'offline' | 'error';
    waitingCount: number;
}

function needsYou(waiting: SidebarWaitingGroup[]): SidebarSection {
    return {
        id: 'needs-you',
        kind: 'needs-you',
        label: i18next.t('shell:sidebar.needsYou'),
        rows: waiting.flatMap((group) => group.rows),
        waiting,
        viewCount: 0
    };
}

/* A row of another project's list, keyed apart from the same ids on another machine and pointing at where it lives. */
function qualify<Row extends SidebarRow>(group: SidebarGroup, row: Row): Row {
    return {
        ...row,
        rowId: `${group.key}:${row.rowId}`,
        target: {
            endpointId: group.endpointId,
            projectId: group.summary.projectId,
            viewId: row.type === 'view' ? row.view.id : row.viewId,
            ...(row.type === 'node' ? { nodeId: row.node.id, ...(row.node.run ? { run: row.node.run } : {}) } : {}),
            ...(row.type === 'subagent' ? { subagent: { toolUseId: row.subagent.toolUseId, description: row.subagent.title } } : {})
        }
    };
}

function waitingIn(group: SidebarGroup): SidebarRow[] {
    const own = buildSidebar({ project: group.project, expandedIds: new Set() });
    const seen = new Set<string>();
    const rows: SidebarRow[] = [];
    for (const row of own.find((section) => section.kind === 'needs-you')?.rows ?? []) {
        if (row.type !== 'node' || seen.has(row.node.id)) {
            continue;
        }
        seen.add(row.node.id);
        rows.push(qualify(group, row));
    }
    return rows;
}

/* A project the machine could not read right now has no run that waits, as its count says none. */
function runRows(group: SidebarGroup): SidebarNodeRow[] {
    return group.state !== 'ready'
        ? []
        : waitingRuns(group.project).map((node) =>
              qualify(group, { type: 'node', rowId: `run:${node.run?.runId ?? node.id}`, node, viewId: '', viewName: null })
          );
}

/*
 * "Needs you" over every project, one heading per project: the one on screen first, the others in
 * the sidebar's order. A project the machine could not read right now says nothing, since its
 * statuses are from before.
 */
function needsYouSection(groups: readonly SidebarGroup[], onScreen?: readonly SidebarRow[]): SidebarSection | null {
    const waiting: (SidebarWaitingGroup & { group: SidebarGroup })[] = [];
    for (const group of [...groups.filter((group) => group.active), ...groups.filter((group) => !group.active)]) {
        if (group.state !== 'ready') {
            continue;
        }
        const rows = group.active && onScreen ? [...onScreen] : waitingIn(group);
        if (rows.length > 0) {
            waiting.push({ key: group.key, label: group.summary.name, rows, group });
        }
    }
    if (waiting.length === 0) {
        return null;
    }
    const machines = new Set(waiting.map(({ group }) => group.endpointId)).size;
    const alone = waiting.length === 1 && waiting[0].group.active;
    return needsYou(
        waiting.map(({ key, label, rows, group }) => ({
            key,
            label: alone ? null : machines > 1 ? `${label} · ${group.machineLabel}` : label,
            rows
        }))
    );
}

export function buildCombinedSidebar(groups: readonly SidebarGroup[], order?: SidebarNodeOrder): SidebarSection[] {
    const sections: SidebarSection[] = [];
    for (const group of groups) {
        const own = buildSidebar({ project: group.project, expandedIds: group.expandedIds, order }, group.key);
        const views = own.find((section) => section.kind === 'views')!;
        sections.push({ ...views, group, runs: runRows(group), rows: group.collapsed ? [] : views.rows.map((row) => qualify(group, row)) });
    }
    const waiting = needsYouSection(groups);
    return waiting ? [waiting, ...sections] : sections;
}

/* The list of the project on screen, with "Needs you" drawn from every open project. The project on
   screen keeps its own rows, read live and revealed in place; until it is among the groups, the
   block keeps to what this window knows itself. */
export function buildSidebarEverywhere(input: SidebarInput, groups: readonly SidebarGroup[]): SidebarSection[] {
    const own = buildSidebar(input);
    if (!groups.some((group) => group.active)) {
        return own;
    }
    const views = own.filter((section) => section.kind !== 'needs-you');
    const waiting = needsYouSection(groups, own.find((section) => section.kind === 'needs-you')?.rows ?? []);
    return waiting ? [waiting, ...views] : views;
}
