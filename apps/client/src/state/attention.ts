import { useChats, type ChatStatuses } from '@adecore/agents-react/state';
import type { AgentStatus, ProjectSidebarView } from '@ruimte/contracts';
import { create } from 'zustand';
import { onlyCameraMoved } from '@/canvas-model/camera-slice';
import { desktop } from '@/desktop/bridge';
import { nodeWork, nodeWorking } from '@/state/agent-work';
import { subscribeCanvases } from '@/state/canvas';
import { subscribeChatStatuses } from '@/state/chats';
import { waitsThroughChild } from '@/state/delegation';
import { useDocument } from '@/state/document';
import { nodesInSight, seenNodes } from '@/state/in-sight';
import { endpointKey, endpointOfNode, splitKey } from '@/state/keys';
import { nodeStop, type NodeStop } from '@/state/node-stop';
import { awaitsRead, keepsTurns, seePushNotifications, subscribePushAttention, unreadOnMachines } from '@/state/push-attention';
import { nodeStatus, useSessions, type SessionsByKey, type StatusOf } from '@/state/sessions';
import { snoozeOf, useSnoozes, type Snoozes } from '@/state/snooze';
import { useTasks, type TasksById } from '@/state/tasks';
import { nodeRefsOfView, nodesOfRow, projectNodes, useViewNodes } from '@/state/view-nodes';
import { currentEndpointId, useEndpointId } from './current-endpoint';

export { readableNodes, seenNodes, sightOf, visibleNodes } from '@/state/in-sight';

/*
 * One source of unread and working counts for marks, badges, notifications and quit protection.
 * Endpoint-scoped keys preserve marks across machine switches and remove them with the machine.
 */

/* Everything one pass of the watcher needs to decide, all of it keyed the same way. */
export interface AttentionPass {
    working: ReadonlySet<string>;
    /* The same set as the pass before it saw. */
    previous: ReadonlySet<string>;
    /* The nodes waiting on a person, which the needs-you count already speaks for. */
    needsYou: ReadonlySet<string>;
    seen: ReadonlySet<string>;
    unseen: ReadonlySet<string>;
    /* The nodes of the open project, and every node its machine holds unread. */
    known: ReadonlySet<string>;
}

/*
 * Which turns ended between the pass before and this one. A turn that stopped to ask something did
 * not end, since that is a person's turn and the needs-you count is already about it. A node that left
 * the project did not end a turn either, it went.
 */
export function settledSince(pass: AttentionPass): string[] {
    return [...pass.previous].filter((key) => !pass.working.has(key) && !pass.needsYou.has(key) && pass.known.has(key));
}

/*
 * Marking and clearing are the same rule read twice, which is why looking at a node while its turn
 * ends never leaves a mark behind, and looking at a marked node always takes it off.
 */
export function nextUnseen(pass: AttentionPass): Set<string> {
    const next = new Set<string>();
    for (const key of [...pass.unseen, ...settledSince(pass)]) {
        if (!pass.seen.has(key) && !pass.working.has(key) && !pass.needsYou.has(key) && pass.known.has(key)) {
            next.add(key);
        }
    }
    return next;
}

/* The three counts the toolbar, the badge and the quit guard all read, as the nodes behind them. */
interface AttentionGroups {
    /* Nodes waiting on a person, in the order the project lists them. */
    needsYou: string[];
    /* Nodes waiting on a person who put them aside for now, which no count includes. */
    snoozed: string[];
    /* Nodes with an agent in the middle of a turn. Never a shell somebody left attached. */
    working: string[];
    /* Nodes whose last turn ended on an error, seen or not. One that left work running stands under `working` too. */
    failed: string[];
    /* Nodes that stand still on a limit, seen or not, and under `working` too when they left work running. */
    paused: string[];
    finished: string[];
}

/* How one node stands, whether it was read live from the stores or from the summary of another project. */
interface NodeStanding {
    status: AgentStatus | null | undefined;
    /* On a person, itself or through a child agent no list holds. */
    waits: boolean;
    snoozed: boolean;
    working: boolean;
    unseen: boolean;
    stop: NodeStop | null;
}

/* The groups one node counts in: working beside failed or paused when its last turn left work running. */
export function attentionGroupsOf({ status, waits, snoozed, working, unseen, stop }: NodeStanding): (keyof AttentionGroups)[] {
    if (waits) {
        return [snoozed ? 'snoozed' : 'needsYou'];
    }

    const groups: (keyof AttentionGroups)[] = working ? ['working'] : [];
    const ended = !working && unseen;

    // A terminal, and a chat of an older machine, says no more than its status, so its error counts until somebody looked.
    if (stop?.state === 'failed' || (stop === null && ended && status === 'error')) {
        groups.push('failed');
    } else if (stop?.state === 'paused') {
        groups.push('paused');
    } else if (ended) {
        groups.push('finished');
    }

    return groups;
}

export function groupAttention(
    nodes: readonly StatusOf[],
    sessions: SessionsByKey,
    chats: ChatStatuses,
    endpointId: string,
    unseen: Readonly<Record<string, true>>,
    snoozes: Snoozes,
    tasks: Readonly<Record<string, TasksById>> = {}
): AttentionGroups {
    const groups: AttentionGroups = { needsYou: [], snoozed: [], working: [], failed: [], paused: [], finished: [] };
    const counted = new Set(nodes.map((node) => node.id));
    for (const node of nodes) {
        const machine = endpointOfNode(node, endpointId);
        // A hidden child agent stands in no view, so its parent waits on the person in its place.
        const status = nodeStatus(node, sessions, chats, endpointId);
        const standing: NodeStanding = {
            status,
            waits: status === 'needs-you' || waitsThroughChild(node.id, tasks[machine], sessions, chats, machine, counted),
            snoozed: snoozeOf(snoozes, machine, node.id) !== null,
            working: nodeWorking(node, sessions, chats, endpointId),
            // An agent with work left running, a child agent's included, wakes again and has not finished.
            unseen: isUnseen(unseen, machine, node.id) && nodeWork(node, sessions, chats, endpointId, tasks[machine]) === null,
            stop: nodeStop(node, chats, endpointId)
        };

        for (const group of attentionGroupsOf(standing)) {
            groups[group].push(node.id);
        }
    }
    return groups;
}

export function useWaitingCount(viewId?: string): number {
    const endpointId = useEndpointId();
    const sessions = useSessions((state) => state.byKey);
    const chats = useChats((state) => state.activityByKey);
    const snoozes = useSnoozes((state) => state.byKey);
    const tasks = useTasks((state) => state.byEndpoint);

    return useViewNodes((views) => {
        const view = views.find((entry) => entry.id === viewId);
        const nodes = viewId === undefined ? projectNodes() : view === undefined ? [] : nodeRefsOfView(view);

        return groupAttention(nodes, sessions, chats, endpointId, {}, snoozes, tasks).needsYou.length;
    });
}

/* What the stores know of the agents a node delegated to, which no row of a background project names. */
export interface DelegatedWork {
    tasks: Readonly<Record<string, TasksById>>;
    sessions: SessionsByKey;
    chats: ChatStatuses;
}

interface SidebarWait {
    id: string;
    title: string;
    kind: 'chat' | 'terminal';
    /* The view the node stands in, or is. */
    viewId: string;
    /* That view is a design, of which this is one chat. */
    design?: true;
}

/* Compact rows only know the project machine's statuses. Remote nodes stay out rather than opening a link for a badge. */
export function sidebarWaitingNodes(
    views: readonly ProjectSidebarView[],
    statuses: Readonly<Record<string, AgentStatus>>,
    { tasks, sessions, chats }: DelegatedWork,
    endpointId: string,
    snoozes: Snoozes
): SidebarWait[] {
    const waiting = new Map<string, SidebarWait>();
    const counted = new Set(views.flatMap(nodesOfRow).flatMap((node) => [node.id, ...(node.chats ?? [])]));

    for (const row of views) {
        for (const node of nodesOfRow(row)) {
            if (node.kind !== 'chat' && node.kind !== 'terminal') {
                continue;
            }

            const ids = node.kind === 'chat' ? [node.id, ...(node.chats ?? [])] : [node.id];

            for (const id of ids) {
                if (waiting.has(id) || snoozeOf(snoozes, endpointId, id) !== null) {
                    continue;
                }

                if (statuses[`${node.kind}:${id}`] === 'needs-you' || waitsThroughChild(id, tasks[endpointId], sessions, chats, endpointId, counted)) {
                    waiting.set(id, { id, title: node.title, kind: node.kind, viewId: row.id, ...(row.design === true ? { design: true } : {}) });
                }
            }
        }
    }

    return [...waiting.values()];
}

export function sidebarWaitingCount(
    views: readonly ProjectSidebarView[],
    statuses: Readonly<Record<string, AgentStatus>>,
    delegated: DelegatedWork,
    endpointId: string,
    snoozes: Snoozes
): number {
    return sidebarWaitingNodes(views, statuses, delegated, endpointId, snoozes).length;
}

interface AttentionStore {
    /* Keyed with `endpointKey`. A plain record, so a render subscribes to the object it reads. */
    unseen: Record<string, true>;
    setUnseen(keys: ReadonlySet<string>): void;
}

export const useAttention = create<AttentionStore>((set) => ({
    unseen: {},
    setUnseen(keys) {
        set((state) => {
            const current = Object.keys(state.unseen);
            // The watcher runs on every store change; a new object each time would rerender the
            // toolbar and every node header for a keystroke in a terminal.
            if (current.length === keys.size && current.every((key) => keys.has(key))) {
                return {};
            }
            const unseen: Record<string, true> = {};
            for (const key of keys) {
                unseen[key] = true;
            }
            return { unseen };
        });
    }
}));

/*
 * Whether this node carries a mark. Takes the machine rather than reading the active one, for a list
 * that draws a row per machine (the sidebar) and for a test with no React around it.
 */
export function isUnseen(unseen: Readonly<Record<string, true>>, endpointId: string, nodeId: string): boolean {
    return unseen[endpointKey(endpointId, nodeId)] === true;
}

export function useUnseen(nodeId: string): boolean {
    // Inside the scope of a node that runs elsewhere this is that machine, which is whose marks the node has.
    const endpointId = useEndpointId();
    return useAttention((s) => isUnseen(s.unseen, endpointId, nodeId));
}

/*
 * Keeps the marks, the counts and what the shell is told in step with the stores the hooks write
 * into. Every pass counts the project from scratch, so a subscription that misses a change only ever
 * delays a clear by one event and never leaves a stale mark behind. The machine keeps the marks, so a
 * node read on a phone or in another window loses its mark here too. Only for a machine that does not
 * keep finished turns this window marks what it sees end itself, in the open project alone.
 */
export function startAttentionWatch(): () => void {
    let previous: ReadonlySet<string> = new Set<string>();
    let inProject: ReadonlySet<string> = new Set<string>();
    let told = '';

    const pass = (): void => {
        const nodes = projectNodes();
        const endpointId = currentEndpointId();
        // A node keeps its marks under the machine it runs on, which is another one for a node that was made to run elsewhere.
        const machineOfNode = new Map(nodes.map((node) => [node.id, endpointOfNode(node, endpointId)]));
        const keyOf = (nodeId: string): string => endpointKey(machineOfNode.get(nodeId) ?? endpointId, nodeId);
        const sessions = useSessions.getState().byKey;
        const chats = useChats.getState().statusByKey;
        const groups = groupAttention(
            nodes,
            sessions,
            chats,
            endpointId,
            useAttention.getState().unseen,
            useSnoozes.getState().byKey,
            useTasks.getState().byEndpoint
        );
        const visible = seenNodes(document.hasFocus(), nodesInSight());
        const visibleOn = new Map<string, Set<string>>();
        for (const nodeId of visible) {
            const machine = machineOfNode.get(nodeId) ?? endpointId;
            visibleOn.set(machine, (visibleOn.get(machine) ?? new Set<string>()).add(nodeId));
        }
        seePushNotifications(visibleOn);
        inProject = new Set(nodes.map((node) => keyOf(node.id)));
        const markedHere = (key: string): boolean => !keepsTurns(splitKey(key).endpointId);
        const unread = unreadOnMachines();
        const result: AttentionPass = {
            working: new Set(groups.working.map(keyOf)),
            previous: new Set([...previous].filter(markedHere)),
            // A snoozed node still waits, so its turn has not ended and it earns no mark.
            needsYou: new Set([...groups.needsYou, ...groups.snoozed].map(keyOf)),
            seen: new Set([...visible].map(keyOf)),
            unseen: new Set([...Object.keys(useAttention.getState().unseen).filter(markedHere), ...unread]),
            known: new Set([...inProject, ...unread])
        };
        const marks = nextUnseen(result);
        previous = result.working;
        useAttention.getState().setUnseen(marks);
        // The marks this pass just set are part of the badge, so it counts them and not the old ones. Like the other counts it is about the open project.
        const finished = [...marks].filter((key) => inProject.has(key)).length;
        const activity = { working: groups.working.length, attention: groups.needsYou.length + finished };
        const line = `${activity.working}/${activity.attention}`;
        if (line !== told) {
            told = line;
            desktop()?.setAgentActivity?.(activity);
        }
    };

    /*
     * A canvas changes on every pointer move of a pan, and the answer only matters once a frame.
     * The stores the hooks write into are never throttled, since a turn that ends in a window nobody
     * is looking at has to be noticed, and a hidden window is given no frames at all.
     */
    let queued = false;
    const schedule = (): void => {
        if (queued) {
            return;
        }
        queued = true;
        requestAnimationFrame(() => {
            queued = false;
            pass();
        });
    };

    const offSessions = useSessions.subscribe(pass);
    const offChats = subscribeChatStatuses(pass);
    const offCanvases = subscribeCanvases((_viewId, state, previous) => {
        // Panning or zooming can only clear a mark or an unread entry of this project; skip the pass when there are none.
        const { unseen } = useAttention.getState();

        if (onlyCameraMoved(state, previous) && ![...inProject].some((key) => unseen[key] === true || awaitsRead(key))) {
            return;
        }

        schedule();
    });
    const offDocument = useDocument.subscribe(schedule);
    const offPushAttention = subscribePushAttention(pass);
    const offSnoozes = useSnoozes.subscribe(pass);
    const offTasks = useTasks.subscribe(pass);
    window.addEventListener('focus', pass);
    window.addEventListener('blur', pass);
    pass();
    return () => {
        offSessions();
        offChats();
        offCanvases();
        offDocument();
        offPushAttention();
        offSnoozes();
        offTasks();
        window.removeEventListener('focus', pass);
        window.removeEventListener('blur', pass);
    };
}
