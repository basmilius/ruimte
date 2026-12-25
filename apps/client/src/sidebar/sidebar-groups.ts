import { useChats } from '@adecore/agents-react/state';
import type { AgentStatus, ProjectSidebarView } from '@ruimte/contracts';
import { useEffect, useMemo } from 'react';
import { useCardWaits } from '@/attention/card-waits';
import { isUnseen, sidebarWaitingCount, useAttention, useWaitingCount } from '@/state/attention';
import { childWaitOf } from '@/state/delegation';
import { useEndpoints } from '@/state/endpoints';
import { listedEndpoints } from '@/state/local-machine';
import { activityOf, useNodeActivity } from '@/state/node-activity';
import { useProject } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { useSessions } from '@/state/sessions';
import { useSettings } from '@/state/settings';
import { snoozeOf, useSnoozes } from '@/state/snooze';
import { useTasks } from '@/state/tasks';
import { useWaitingSince, waitDetailsOf } from '@/state/waiting';
import { machineTransport } from '@/transport/index';
import { placeSeparators, sidebarProjectKey, useSidebarMachines, useSidebarProjects, type SeparatorPlaces } from '../project/sidebar-projects';
import { withChats, type SidebarGroup, type SidebarNode, type SidebarProject } from '../surface/sidebar-rows';
import { sidebarSelection } from './sidebar-selection';
import { subagentsUnder } from './subagents';

type ListedNode = ProjectSidebarView['nodes'][number];

export function useSidebarGroups(enabled: boolean, active: SidebarProject, expandedIds: ReadonlySet<string>) {
    const endpoints = useEndpoints((state) => state.endpoints);
    const current = useProject((state) => state.current);
    const currentEndpointId = useProject((state) => state.currentEndpointId);
    const cached = useProjectList((state) => state.projects);
    // Kept by hand: an effect depends on it, through `result`.
    const selected = useMemo(
        () => sidebarSelection(cached, listedEndpoints(endpoints), current && currentEndpointId ? { endpointId: currentEndpointId, summary: current } : null),
        [cached, endpoints, current, currentEndpointId]
    );
    const machines = useSidebarMachines(enabled, [...new Set(selected.map((row) => row.endpointId))]);
    const collapsed = useSidebarProjects((state) => state.collapsed);
    const expandedViews = useSidebarProjects((state) => state.expandedViews);
    const listsSubagents = useSettings((state) => state.sidebarSubagents);
    const foldedChats = useSidebarProjects((state) => state.foldedChats);
    const order = useSidebarProjects((state) => state.order);
    const separators = useSidebarProjects((state) => state.separators);
    const snoozes = useSnoozes((state) => state.byKey);
    const activities = useNodeActivity((state) => state.byKey);
    const activeWaiting = useWaitingCount();
    const sessions = useSessions((state) => state.byKey);
    const chats = useChats((state) => state.activityByKey);
    const tasks = useTasks((state) => state.byEndpoint);
    const waitingSince = useWaitingSince((state) => state.byKey);
    const unseen = useAttention((state) => state.unseen);
    const cardWaits = useCardWaits();
    // Kept by hand: an effect depends on it.
    const result = useMemo(() => {
        if (!enabled) {
            return { groups: [], incomplete: [], order: [], separators: { before: {}, trailing: [] } as SeparatorPlaces };
        }
        const groups: SidebarGroup[] = [];
        const incomplete: { label: string; state: SidebarGroup['state'] }[] = [];
        for (const endpoint of listedEndpoints(endpoints)) {
            const projects = selected.filter((row) => row.endpointId === endpoint.id);
            if (projects.length === 0) {
                continue;
            }
            const snapshot = machines[endpoint.id];
            if (snapshot?.state !== 'ready') {
                incomplete.push({ label: endpoint.label, state: snapshot?.state ?? 'loading' });
            }
            for (const { summary } of projects) {
                const listed = snapshot?.projects.find((project) => project.summary.projectId === summary.projectId);
                const views = listed?.views ?? null;
                const drawn = listed?.drawn ?? [];
                const key = sidebarProjectKey(endpoint.id, summary.projectId);
                const isActive = currentEndpointId === endpoint.id && current?.projectId === summary.projectId;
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
                // What a machine holds unread may be a wait, and the row says that itself.
                const endedUnseen = (id: string, status: AgentStatus | null): boolean =>
                    status !== 'running' && status !== 'needs-you' && isUnseen(unseen, endpoint.id, id);
                const asRow = (value: Omit<ListedNode, 'chats'>): SidebarNode => {
                    const status = statusOf(value.kind, value.id, value.status);

                    return {
                        ...value,
                        draft: false,
                        status,
                        finished: endedUnseen(value.id, status),
                        snoozedUntil: snoozeOf(snoozes, endpoint.id, value.id),
                        activity: activityOf(activities, endpoint.id, value.id),
                        wait: waitDetailsOf(value, sessions, chats, waitingSince, endpoint.id, cardWaits),
                        childWait: state === 'ready' ? childWaitOf(value.id, tasks[endpoint.id], sessions, chats, endpoint.id) : null
                    };
                };

                const node = ({ chats: later = [], ...value }: ListedNode): SidebarNode => {
                    const own = asRow(value);

                    if (later.length === 0) {
                        return own;
                    }

                    return withChats(own, [
                        { ...own, chatOf: value.id },
                        // The wire sends only the ids of later chats, so each goes by the title of its design.
                        ...later.map((id) => ({ ...asRow({ id, title: value.title, kind: value.kind, provider: null }), chatOf: value.id }))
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
                            : isActive
                              ? activeWaiting
                              : sidebarWaitingCount([...(views ?? []), ...drawn], snapshot?.statuses ?? {}, { tasks, sessions, chats }, endpoint.id, snoozes),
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
        if (kept.length === 0) {
            added.sort((a, b) => b.summary.lastOpenedAt - a.summary.lastOpenedAt);
        }
        // The keys of projects not on screen stay, so a project that opens again takes its old place.
        const nextOrder = [...order, ...added.map((group) => group.key)];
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
        snoozes,
        activities,
        sessions,
        chats,
        tasks,
        waitingSince,
        unseen,
        cardWaits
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
