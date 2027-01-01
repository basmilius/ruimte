import { clipText } from '@ruimte/contracts';
import {
    PUSH_PLAINTEXT_MAX_BYTES,
    PUSH_WIDGET_TITLE_MAX,
    PUSH_WIDGET_VIEWS_MAX,
    type PushAlertContent,
    type PushWidgetAsk,
    type PushWidgetProject,
    type PushWidgetState
} from '@ruimte/pulsar';

export interface WidgetNode {
    nodeId: string;
    target: PushAlertContent['target'];

    /* Since when it works, null for one that only left commands running. */
    startedAt: number | null;

    waits: boolean;
    works: boolean;
}

/* Where a person finds a node: itself, or the first chat above a hidden agent that a project shows. */
export interface WidgetPlace {
    nodeId: string;
    projectId: string;
    viewId: string;
}

export interface WidgetSources {
    at: number;
    nodes: readonly WidgetNode[];
    placeOf(nodeId: string): WidgetPlace | null;
    /* The agent that waits on this one for an open task. */
    parentOf(nodeId: string): string | null;
    snoozed(nodeId: string): boolean;
    titleOf(nodeId: string): string;
    askOf(nodeId: string): PushWidgetAsk | null;
}

// Each tried in turn, since a shorter title says more than a widget that stays behind.
const TITLE_LENGTHS = [PUSH_WIDGET_TITLE_MAX, 32, 16];

/* The agents that go on, with everyone above them that waits for a task, each with the start of its own work. */
function workingNodes({ nodes, parentOf }: WidgetSources): Map<string, number | null> {
    const working = new Map(nodes.filter((node) => node.works).map((node) => [node.nodeId, node.startedAt]));

    for (const nodeId of [...working.keys()]) {
        let parent = parentOf(nodeId);

        while (parent !== null && !working.has(parent)) {
            working.set(parent, nodes.find((node) => node.nodeId === parent)?.startedAt ?? null);
            parent = parentOf(parent);
        }
    }

    return working;
}

/* What the widgets of a phone show of this machine: per project, who waits on a person and where agents work. */
export function widgetState(sources: WidgetSources): PushWidgetState {
    const projects = new Map<string, PushWidgetProject>();
    const waiting = new Set<string>();
    const counted = new Set<string>();

    const projectOf = (id: string): PushWidgetProject => {
        const project = projects.get(id) ?? { id, waiting: [], working: [] };

        projects.set(id, project);

        return project;
    };

    for (const node of sources.nodes) {
        const place = node.waits ? sources.placeOf(node.nodeId) : null;

        if (place === null || waiting.has(place.nodeId) || sources.snoozed(node.nodeId) || sources.snoozed(place.nodeId)) {
            continue;
        }

        const ask = sources.askOf(node.nodeId);

        waiting.add(place.nodeId);
        projectOf(place.projectId).waiting.push({
            nodeId: place.nodeId,
            ...(place.viewId === place.nodeId ? {} : { viewId: place.viewId }),
            target: node.target,
            title: clipText(sources.titleOf(place.nodeId), PUSH_WIDGET_TITLE_MAX),
            ...(ask === null ? {} : { ask })
        });
    }

    for (const [nodeId, startedAt] of workingNodes(sources)) {
        const place = sources.placeOf(nodeId);

        if (place === null || waiting.has(place.nodeId) || counted.has(place.nodeId)) {
            continue;
        }

        counted.add(place.nodeId);

        const { working } = projectOf(place.projectId);
        const view = working.find((entry) => entry.viewId === place.viewId);

        if (view === undefined) {
            working.push({ viewId: place.viewId, count: 1, ...(startedAt === null ? {} : { since: startedAt }) });

            continue;
        }

        view.count += 1;

        if (startedAt !== null) {
            view.since = Math.min(view.since ?? startedAt, startedAt);
        }
    }

    return { at: sources.at, projects: [...projects.values()] };
}

/* What two states say, whenever each was taken. */
export function widgetKey({ projects }: PushWidgetState): string {
    return JSON.stringify(projects);
}

function clipped(state: PushWidgetState, titleLength: number): PushWidgetState {
    return {
        ...state,
        projects: state.projects.map((project) => ({
            ...project,
            waiting: project.waiting.map((entry) => ({ ...entry, title: clipText(entry.title, titleLength) }))
        }))
    };
}

/*
 * The content with the state beside it, its titles as long as one push holds. A state that fits in no length is left
 * out whole, since a phone would take a part of it for everything there is.
 */
export function withWidgets<Content extends object>(content: Content, state: PushWidgetState): Content & { widgets?: PushWidgetState } {
    if (state.projects.some((project) => project.waiting.length > PUSH_WIDGET_VIEWS_MAX || project.working.length > PUSH_WIDGET_VIEWS_MAX)) {
        return content;
    }

    for (const length of TITLE_LENGTHS) {
        const filled = { ...content, widgets: clipped(state, length) };

        if (Buffer.byteLength(JSON.stringify(filled)) <= PUSH_PLAINTEXT_MAX_BYTES) {
            return filled;
        }
    }

    return content;
}
