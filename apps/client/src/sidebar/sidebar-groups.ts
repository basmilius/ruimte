import type { AgentStatus, ProjectSidebarView } from '@ruimte/contracts';
import { useEffect, useMemo } from 'react';
import { nodeWork } from '@/state/agent-work';
import { sidebarWaitingCount, useWaitingCount } from '@/state/attention';
import { useEndpoints } from '@/state/endpoints';
import { listedEndpoints } from '@/state/local-machine';
import { useProject } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { useRoutineFailures } from '@/state/routine-failures';
import { useRoutineLists } from '@/state/routine-lists';
import { nodeProvider } from '@/state/sessions';
import { useSettings } from '@/state/settings';
import { machineTransport } from '@/transport/index';
import {
    placeSeparators,
    sidebarProjectKey,
    useSidebarMachines,
    useSidebarMachineWatch,
    useSidebarProjects,
    withNewProjects,
    type SeparatorPlaces
} from '../project/sidebar-projects';
import { withChats, type SidebarGroup, type SidebarNode, type SidebarProject } from '../surface/sidebar-rows';
import { agentNode, type AgentStores } from './agent-node';
import type { IncompleteSource } from './IncompleteSources';
import { routineRuns } from './routine-runs';
import { sidebarSelection } from './sidebar-selection';
import { subagentsUnder } from './subagents';

type ListedNode = ProjectSidebarView['nodes'][number];

/* The projects the list shows, on every machine it names. */
function useSelectedProjects() {
    const endpoints = useEndpoints((state) => state.endpoints);
    const current = useProject((state) => state.current);
    const currentEndpointId = useProject((state) => state.currentEndpointId);
    const cached = useProjectList((state) => state.projects);

    // Kept by hand: an effect depends on it, through the groups.
    return useMemo(
        () => sidebarSelection(cached, listedEndpoints(endpoints), current && currentEndpointId ? { endpointId: currentEndpointId, summary: current } : null),
        [cached, endpoints, current, currentEndpointId]
    );
}

function endpointIdsOf(selected: ReturnType<typeof useSelectedProjects>): string[] {
    return [...new Set(selected.map((row) => row.endpointId))];
}

/*
 * Keeps the machines of the list linked and observed while it is not on screen: the badges on the project tabs read them,
 * and the list is complete when it comes back.
 */
export function useHeldSidebarMachines(enabled: boolean): void {
    useSidebarMachineWatch(enabled, endpointIdsOf(useSelectedProjects()));
}

/* `active` is the project on screen as it stands here, or null for a list outside any project. */
export function useSidebarGroups(enabled: boolean, active: SidebarProject | null, expandedIds: ReadonlySet<string>, stores: AgentStores) {
    const endpoints = useEndpoints((state) => state.endpoints);
    const current = useProject((state) => state.current);
    const currentEndpointId = useProject((state) => state.currentEndpointId);
    const selected = useSelectedProjects();
    const machines = useSidebarMachines(enabled, endpointIdsOf(selected));
    const collapsed = useSidebarProjects((state) => state.collapsed);
    const expandedViews = useSidebarProjects((state) => state.expandedViews);
    const listsSubagents = useSettings((state) => state.sidebarSubagents);
    const foldedChats = useSidebarProjects((state) => state.foldedChats);
    const order = useSidebarProjects((state) => state.order);
    const separators = useSidebarProjects((state) => state.separators);
    const activeWaiting = useWaitingCount();
    const routines = useRoutineLists((state) => state.lists);
    const failuresSeen = useRoutineFailures((state) => state.seen);
    // Kept by hand: an effect depends on it.
    const result = useMemo(() => {
        if (!enabled) {
            return { groups: [], incomplete: [], order: [], separators: { before: {}, trailing: [] } as SeparatorPlaces };
        }
        const { sessions, chats, tasks, snoozes } = stores;
        const groups: SidebarGroup[] = [];
        const incomplete: IncompleteSource[] = [];
        for (const endpoint of listedEndpoints(endpoints)) {
            const projects = selected.filter((row) => row.endpointId === endpoint.id);
            if (projects.length === 0) {
                continue;
            }
            const snapshot = machines[endpoint.id];
            if (snapshot?.state !== 'ready') {
                incomplete.push({ label: endpoint.label, endpointId: endpoint.id, state: snapshot?.state ?? 'loading' });
            }
            for (const { summary } of projects) {
                const listed = snapshot?.projects.find((project) => project.summary.projectId === summary.projectId);
                const views = listed?.views ?? null;
                const drawn = listed?.drawn ?? [];
                const key = sidebarProjectKey(endpoint.id, summary.projectId);
                const isActive = active !== null && currentEndpointId === endpoint.id && current?.projectId === summary.projectId;
                const state = isActive
                    ? machineTransport(endpoint.id).status === 'open'
                        ? 'ready'
                        : 'offline'
                    : !summary.available
                      ? 'error'
                      : snapshot?.state === 'ready' && views === null
                        ? 'error'
                        : (snapshot?.state ?? 'loading');
                const statusOf = (kind: string, id: string, stored: AgentStatus | null | undefined): AgentStatus | null =>
                    state === 'ready' ? (snapshot?.statuses[`${kind}:${id}`] ?? stored ?? null) : null;
                const asRow = (value: Omit<ListedNode, 'chats'>): SidebarNode => {
                    const row = `${value.kind}:${value.id}`;
                    const ready = state === 'ready';
                    const turn = snapshot?.turns[row] === undefined ? null : 'turn';
                    const own = agentNode(
                        { ...value, provider: nodeProvider({ ...value, provider: value.provider ?? undefined }, chats, endpoint.id) ?? null },
                        {
                            status: statusOf(value.kind, value.id, value.status),
                            stop: ready ? (snapshot?.stops[row] ?? null) : null,
                            // The stores hold every chat of a linked machine, but a terminal only of the project on screen.
                            work: ready ? (turn ?? (value.kind === 'chat' ? nodeWork(value, sessions, chats, endpoint.id, tasks[endpoint.id]) : null)) : null
                        },
                        stores,
                        endpoint.id
                    );

                    // What this window last heard of a machine that is away is from before.
                    return ready ? own : { ...own, childWait: null, alerts: [], silentSince: null };
                };
                const runsOf = (): SidebarNode[] => {
                    const list = routines[endpoint.id];

                    return state === 'ready' && list?.status === 'ready'
                        ? routineRuns(list.result.routines, summary.projectId, endpoint.id, failuresSeen[endpoint.id], stores)
                        : [];
                };
                const runs = isActive ? (active.runs ?? []) : runsOf();

                const node = ({ chats: later, ...value }: ListedNode): SidebarNode => {
                    if (later === undefined) {
                        return asRow(value);
                    }

                    // Only a design lists its later chats, also when it has none.
                    const own = { ...asRow(value), design: true };

                    if (later.length === 0) {
                        return own;
                    }

                    return withChats(own, [
                        { ...own, chatOf: value.id },
                        // The wire sends only the ids of later chats, so each goes by the title of its design.
                        ...later.map((id) => ({ ...asRow({ id, title: value.title, kind: value.kind, provider: null }), chatOf: value.id, design: true }))
                    ]);
                };

                if (state === 'error' && snapshot?.state === 'ready') {
                    incomplete.push({ label: `${summary.name} · ${endpoint.label}`, state });
                }
                const activeNode = (value: SidebarNode): SidebarNode => ({
                    ...value,
                    // The snapshot knows only the first chat of a design, whose row already speaks for them all.
                    status: state !== 'ready' ? null : value.chats ? value.status : (snapshot?.statuses[`${value.kind}:${value.id}`] ?? value.status)
                });
                groups.push({
                    key,
                    endpointId: endpoint.id,
                    summary: isActive ? current! : summary,
                    machineLabel: endpoint.label,
                    active: isActive,
                    collapsed: collapsed.includes(key),
                    state,
                    waitingCount:
                        state !== 'ready'
                            ? 0
                            : (isActive
                                  ? activeWaiting
                                  : sidebarWaitingCount(
                                        [...(views ?? []), ...drawn],
                                        snapshot?.statuses ?? {},
                                        { tasks, sessions, chats },
                                        endpoint.id,
                                        snoozes
                                    )) + runs.filter((run) => run.status === 'needs-you' && !run.snoozedUntil).length,
                    expandedIds: isActive ? expandedIds : new Set(expandedViews[key] ?? []),
                    project: isActive
                        ? {
                              ...active,
                              views: active.views.map((view) => ({
                                  ...view,
                                  nodes: view.nodes.map(activeNode),
                                  self: view.self ? activeNode(view.self) : null,
                                  ...(state === 'ready' ? {} : { subagents: undefined })
                              }))
                          }
                        : {
                              activeViewId: null,
                              openViewIds: [],
                              runs,
                              views: (views ?? []).map(({ design, ...view }) => ({
                                  ...view,
                                  // The wire's kinds are a closed list, so a design arrives as an unknown row that says what it is.
                                  kind: design === true ? 'design' : view.kind,
                                  nodes: view.nodes.map(node),
                                  self: view.self ? node(view.self) : null,
                                  ...(listsSubagents && state === 'ready'
                                      ? subagentsUnder(view, { chats, sessions, tasks: tasks[endpoint.id], endpointId: endpoint.id, foldedChats })
                                      : {})
                              })),
                              drawn: drawn.map((view) => ({ ...view, nodes: [], self: view.self ? node(view.self) : null, hidden: true }))
                          }
                });
            }
        }
        const keys = new Set(groups.map((group) => group.key));
        const kept = order.filter((key) => keys.has(key));
        const added = groups.filter((group) => !kept.includes(group.key));
        // A first list leads with what was used last. Several that join a list, opened while the sidebar was closed, come in the order they were opened.
        added.sort((a, b) => (a.summary.lastOpenedAt - b.summary.lastOpenedAt) * (kept.length === 0 ? -1 : 1));
        // The keys of projects not on screen stay, so a project that opens again takes its old place.
        const nextOrder = withNewProjects(
            order,
            added.map((group) => group.key),
            separators
        );
        // The Chats project leads, wherever the order has it.
        const rank = (group: SidebarGroup): number => (group.summary.scratch === true ? -1 : nextOrder.indexOf(group.key));
        groups.sort((a, b) => rank(a) - rank(b));
        const places = placeSeparators(
            nextOrder,
            groups.filter((group) => group.summary.scratch !== true).map((group) => group.key),
            separators
        );
        return { groups, incomplete, order: nextOrder, separators: places };
    }, [
        enabled,
        machines,
        endpoints,
        current,
        currentEndpointId,
        selected,
        collapsed,
        expandedViews,
        listsSubagents,
        foldedChats,
        expandedIds,
        active,
        activeWaiting,
        order,
        separators,
        stores,
        routines,
        failuresSeen
    ]);
    useEffect(() => {
        if (!enabled) {
            return;
        }
        if (result.order.length !== order.length || result.order.some((key, at) => key !== order[at])) {
            useSidebarProjects.getState().setOrder(result.order);
        }
    }, [enabled, result.order, order]);
    return result;
}
