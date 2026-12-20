import { useChats, type ChatStatuses } from '@adecore/agents-react/state';
import type { AgentStatus, ProjectSidebarView } from '@ruimte/contracts';
import { create } from 'zustand';
import { onlyCameraMoved } from '@/canvas-model/camera-slice';
import { desktop } from '@/desktop/bridge';
import { nodeWorking } from '@/state/agent-work';
import { subscribeCanvases } from '@/state/canvas';
import { subscribeChatStatuses } from '@/state/chats';
import { waitsThroughChild } from '@/state/delegation';
import { useDocument } from '@/state/document';
import { nodesInSight, seenNodes } from '@/state/in-sight';
import { dropEndpoint, endpointKey, endpointOfNode } from '@/state/keys';
import { hasUnreadPushNotifications, seePushNotifications, subscribePushAttention, unreadOnMachine } from '@/state/push-attention';
import { nodeStatus, useSessions, type SessionsByKey, type StatusOf } from '@/state/sessions';
import { snoozeOf, useSnoozes, type Snoozes } from '@/state/snooze';
import { useTasks, type TasksById } from '@/state/tasks';
import { nodeRefsOfView, projectNodes, useViewNodes } from '@/state/view-nodes';
import { currentEndpointId, useEndpointId } from './current-endpoint';

export { readableNodes, seenNodes, sightOf, visibleNodes, type CanvasSight } from '@/state/in-sight';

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
    /* The nodes whose agent has a status in the stores. A project switch empties them until the machine lists its statuses again. */
    reported: ReadonlySet<string>;
}

/*
 * Which turns ended between the pass before and this one. A turn that stopped to ask something did
 * not end, since that is a person's turn and the needs-you count is already about it. A node without a
 * status did not end a turn either, nothing is known of it.
 */
export function settledSince(pass: AttentionPass): string[] {
    return [...pass.previous].filter((key) => !pass.working.has(key) && !pass.needsYou.has(key) && pass.reported.has(key));
}

/* What the next pass compares with: a turn whose status went away still runs until a status says otherwise. */
export function stillWorking(pass: AttentionPass): Set<string> {
    return new Set([...pass.working, ...[...pass.previous].filter((key) => !pass.reported.has(key))]);
}

/*
 * Marking and clearing are the same rule read twice, which is why looking at a node while its turn
 * ends never leaves a mark behind, and looking at a marked node always takes it off. A mark outlives
 * its project leaving the window, since nobody looked at the node by switching away.
 */
export function nextUnseen(pass: AttentionPass): Set<string> {
    const next = new Set<string>();
    for (const key of [...pass.unseen, ...settledSince(pass)]) {
        if (!pass.seen.has(key) && !pass.working.has(key) && !pass.needsYou.has(key)) {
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
    finished: string[];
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
    const groups: AttentionGroups = { needsYou: [], snoozed: [], working: [], finished: [] };
    const counted = new Set(nodes.map((node) => node.id));
    for (const node of nodes) {
        const machine = endpointOfNode(node, endpointId);
        // A hidden child agent stands in no view, so its parent waits on the person in its place.
        const waits =
            nodeStatus(node, sessions, chats, endpointId) === 'needs-you' || waitsThroughChild(node.id, tasks[machine], sessions, chats, machine, counted);
        if (waits) {
            if (snoozeOf(snoozes, machine, node.id) !== null) {
                groups.snoozed.push(node.id);
            } else {
                groups.needsYou.push(node.id);
            }
            continue;
        }
        if (nodeWorking(node, sessions, chats, endpointId)) {
            groups.working.push(node.id);
            continue;
        }
        if (unseen[endpointKey(machine, node.id)] === true) {
            groups.finished.push(node.id);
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

/* Compact rows only know the project machine's statuses. Remote nodes stay out rather than opening a link for a badge. */
export function sidebarWaitingNodes(
    views: readonly ProjectSidebarView[],
    statuses: Readonly<Record<string, AgentStatus>>,
    { tasks, sessions, chats }: DelegatedWork,
    endpointId: string,
    snoozes: Snoozes
): { id: string; title: string; kind: 'chat' | 'terminal' }[] {
    const waiting = new Map<string, { id: string; title: string; kind: 'chat' | 'terminal' }>();
    const counted = new Set(
        views.flatMap((row) => [...row.nodes, ...(row.self === null ? [] : [row.self])]).flatMap((node) => [node.id, ...(node.chats ?? [])])
    );

    for (const row of views) {
        for (const node of [...row.nodes, ...(row.self === null ? [] : [row.self])]) {
            if (node.kind !== 'chat' && node.kind !== 'terminal') {
                continue;
            }

            const ids = node.kind === 'chat' ? [node.id, ...(node.chats ?? [])] : [node.id];

            for (const id of ids) {
                if (waiting.has(id) || snoozeOf(snoozes, endpointId, id) !== null) {
                    continue;
                }

                if (statuses[`${node.kind}:${id}`] === 'needs-you' || waitsThroughChild(id, tasks[endpointId], sessions, chats, endpointId, counted)) {
                    waiting.set(id, { id, title: node.title, kind: node.kind });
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
    forget(endpointId: string): void;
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
    },
    forget(endpointId) {
        set((state) => ({ unseen: dropEndpoint(state.unseen, endpointId) }));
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

/* A node of a project this window had open, with the machine it runs on. */
interface WatchedNode {
    id: string;
    kind: StatusOf['kind'];
    endpointId: string;
}

/*
 * Keeps the marks, the counts and what the shell is told in step with the stores the hooks write
 * into. Every pass counts the project from scratch, so a subscription that misses a change only ever
 * delays a clear by one event and never leaves a stale mark behind.
 */
export function startAttentionWatch(): () => void {
    let previous: ReadonlySet<string> = new Set<string>();
    // The nodes of the projects this window left stay in here, so a turn that ends after the switch still leaves its mark.
    const watched = new Map<string, WatchedNode>();
    let inProject: ReadonlySet<string> = new Set<string>();
    let told = '';

    const pass = (): void => {
        const nodes = projectNodes();
        const endpointId = currentEndpointId();
        // A node keeps its marks under the machine it runs on, which is another one for a node that was made to run elsewhere.
        const machineOfNode = new Map(nodes.map((node) => [node.id, endpointOfNode(node, endpointId)]));
        const keyOf = (nodeId: string): string => endpointKey(machineOfNode.get(nodeId) ?? endpointId, nodeId);
        const machines = new Set([endpointId, ...machineOfNode.values()]);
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

        for (const node of nodes) {
            watched.set(keyOf(node.id), { id: node.id, kind: node.kind, endpointId: machineOfNode.get(node.id) ?? endpointId });
        }

        const working = new Set(groups.working.map(keyOf));
        // A snoozed node still waits, so its turn has not ended and it earns no mark.
        const needsYou = new Set([...groups.needsYou, ...groups.snoozed].map(keyOf));
        const reported = new Set<string>();

        for (const [key, { id, kind, endpointId: machine }] of watched) {
            // A terminal that attaches has a row before its agent is known.
            if (chats[key] !== undefined || sessions[key]?.agent !== undefined) {
                reported.add(key);
            }

            if (inProject.has(key)) {
                continue;
            }

            if (nodeStatus({ id, kind }, sessions, chats, machine) === 'needs-you') {
                needsYou.add(key);
            } else if (nodeWorking({ id, kind }, sessions, chats, machine)) {
                working.add(key);
            }
        }

        const result: AttentionPass = {
            working,
            previous,
            needsYou,
            seen: new Set([...visible].map(keyOf)),
            // The machine's own unread entries count too, since a turn that ended while no client was connected still leaves its mark.
            unseen: new Set([
                ...Object.keys(useAttention.getState().unseen),
                ...[...machines].flatMap((machine) =>
                    unreadOnMachine(machine)
                        .map((nodeId) => endpointKey(machine, nodeId))
                        .filter((key) => inProject.has(key))
                )
            ]),
            reported
        };
        const marks = nextUnseen(result);
        previous = stillWorking(result);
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
        // Panning or zooming can only clear a mark of this project or an unread push notification; skip the pass when there are none.
        if (
            onlyCameraMoved(state, previous) &&
            !Object.keys(useAttention.getState().unseen).some((key) => inProject.has(key)) &&
            !hasUnreadPushNotifications()
        ) {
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
