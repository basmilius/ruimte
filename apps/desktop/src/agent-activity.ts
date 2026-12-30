import type { AgentActivity, AgentActivityGroup, AgentActivityItem } from '@ruimte/desktop-bridge';
import { isWindowKey } from './app-windows';

const MAX_ITEMS = 100;
const MAX_TEXT_LENGTH = 200;

/* The most urgent first. */
export const ACTIVITY_GROUPS: readonly AgentActivityGroup[] = ['needs-you', 'unseen', 'working'];

/* What one window reports, checked. */
export type WindowActivity = Required<AgentActivity>;

/* An agent once, with every window that has it. */
export interface ActiveAgent extends AgentActivityItem {
    windowIds: readonly number[];
}

export interface AppActivity {
    /* False without a window that reported, when nobody knows what the agents do. */
    known: boolean;
    working: number;
    attention: number;
    agents: readonly ActiveAgent[];
}

function countOf(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function textOf(value: unknown): string {
    // Cut before the replace, so a page cannot have the shell go through a text of any length.
    return typeof value === 'string' ? value.slice(0, MAX_TEXT_LENGTH).replace(/\s+/g, ' ').trim() : '';
}

function itemOf(value: unknown): AgentActivityItem | null {
    if (typeof value !== 'object' || value === null) {
        return null;
    }

    const { id, title, project, window, group } = value as Record<string, unknown>;
    const known = ACTIVITY_GROUPS.find((entry) => entry === group);

    if (!isWindowKey(id) || known === undefined) {
        return null;
    }

    return { id, title: textOf(title), project: textOf(project), window: isWindowKey(window) ? window : null, group: known };
}

/* What a page sent, or null for anything that is no report. */
export function windowActivityOf(value: unknown): WindowActivity | null {
    if (typeof value !== 'object' || value === null) {
        return null;
    }

    const { working, attention, items } = value as Record<string, unknown>;

    return {
        working: countOf(working),
        attention: countOf(attention),
        items: Array.isArray(items) ? items.slice(0, MAX_ITEMS).flatMap((item: unknown) => itemOf(item) ?? []) : []
    };
}

/*
 * What every window reports together. Each knows of every open project, so an agent they name counts once.
 * What a window counts without naming it, as past the limit, is added as it is.
 */
export function appActivity(windows: Iterable<readonly [windowId: number, activity: WindowActivity]>): AppActivity {
    const agents = new Map<string, ActiveAgent>();
    let working = 0;
    let attention = 0;
    let known = false;

    for (const [windowId, activity] of windows) {
        known = true;
        const named = new Map(activity.items.map((item) => [item.id, item]));
        const namedWorking = [...named.values()].filter((item) => item.group === 'working').length;
        working += Math.max(0, activity.working - namedWorking);
        attention += Math.max(0, activity.attention - (named.size - namedWorking));

        for (const item of named.values()) {
            const earlier = agents.get(item.id);
            // Windows hear of a change a moment apart; the most urgent report stands until they agree.
            const urgent = earlier !== undefined && ACTIVITY_GROUPS.indexOf(earlier.group) <= ACTIVITY_GROUPS.indexOf(item.group) ? earlier : item;
            agents.set(item.id, { ...urgent, windowIds: [...(earlier?.windowIds ?? []), windowId] });
        }
    }

    const listed = [...agents.values()];
    const listedWorking = listed.filter((agent) => agent.group === 'working').length;

    return { known, working: working + listedWorking, attention: attention + listed.length - listedWorking, agents: listed };
}
