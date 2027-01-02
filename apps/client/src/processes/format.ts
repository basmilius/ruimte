import { formatDuration, formatBytes as bytesOf, formatPercent as percentOf } from '@adecore/ui/format';
import { clipText, type ProcessAlert, type ProcessGroup, type ProcessPoint, type VolumeAlert } from '@ruimte/contracts';
import i18next from 'i18next';
import type { SidebarAlert } from '@/surface/sidebar-rows';

/* A number that could not be read is shown as a dash, never as zero. */
const UNREADABLE = '-';

export function formatPercent(value: number | null): string {
    return value === null ? UNREADABLE : percentOf(value);
}

export function formatBytes(value: number | null): string {
    return value === null ? UNREADABLE : bytesOf(value);
}

export function formatRate(value: number | null): string {
    return value === null ? UNREADABLE : `${formatBytes(value)}/s`;
}

/* Read and written together, which is what the disk column and its sort mean. */
export function diskOf(row: { diskRead: number | null; diskWrite: number | null }): number | null {
    return row.diskRead === null && row.diskWrite === null ? null : (row.diskRead ?? 0) + (row.diskWrite ?? 0);
}

/* The fine series once it has two points, the coarse day until then. */
export function chartSeries(fine: readonly ProcessPoint[], coarse: readonly ProcessPoint[]): readonly ProcessPoint[] {
    return fine.length >= 2 ? fine : coarse;
}

const AGENT_NAMES: Record<string, string> = {
    claude: 'Claude Code',
    'anthropic-claude-api': 'Claude API',
    codex: 'Codex',
    antigravity: 'Antigravity',
    copilot: 'Copilot',
    grok: 'Grok',
    nanogpt: 'NanoGPT'
};

export function agentName(kind: string): string {
    return AGENT_NAMES[kind] ?? kind.charAt(0).toUpperCase() + kind.slice(1);
}

/* The warning in one sentence a person reads without knowing what a hook is. */
export function alertText(alert: ProcessAlert, now: number): string {
    const name = alert.name ?? i18next.t('processes:alert.unnamedProcess');
    switch (alert.kind) {
        case 'silent':
            // No duration: a terminal agent's `since` stays behind on a hook that changes nothing but the time.
            return i18next.t('processes:alert.silent');
        case 'busy-after-turn':
            return i18next.t('processes:alert.busyAfterTurn', { name, percent: formatPercent(alert.value) });
        case 'memory':
            return i18next.t('processes:alert.memory', { name, size: formatBytes(alert.value) });
        case 'agent-gone':
            return i18next.t('processes:alert.agentGone', { agent: agentName(alert.name ?? i18next.t('processes:alert.unnamedAgent')) });
        case 'orphan':
            return i18next.t('processes:alert.orphan', { name });
        case 'probe-hung':
            return i18next.t('processes:alert.probeHung', { name, elapsed: formatDuration(now - alert.since) });
    }
}

/*
 * What tells the process from another of the same name. A busy one gets no duration: the machine counts
 * `since` from its oldest measurement, so it moves along.
 */
export function alertDetail(alert: ProcessAlert): string | null {
    return alert.pid === null ? null : i18next.t('processes:alert.pid', { pid: alert.pid });
}

/* A test run can leave a worker per core behind, and the panel lists them all. */
const LISTED_ALERTS = 4;
/* A title may be long enough to push the other warnings off a short window. */
const AGENT_TITLE_LIMIT = 40;

function shortTitle(title: string): string {
    const clipped = clipText(title, AGENT_TITLE_LIMIT).trimEnd();

    return clipped.length < title.trimEnd().length ? `${clipped}…` : clipped;
}

/* The warnings a mark has room for, and how many it leaves out. */
export function listedAlerts(alerts: readonly SidebarAlert[]): { listed: SidebarAlert[]; hidden: number } {
    const listed = alerts.slice(0, LISTED_ALERTS).map((alert) => (alert.agent === undefined ? alert : { ...alert, agent: shortTitle(alert.agent) }));

    return { listed, hidden: alerts.length - listed.length };
}

/* What the tooltip of a mark shows, in one line for a screen reader. */
export function alertsDescription(alerts: readonly SidebarAlert[], now: number): string {
    const { listed, hidden } = listedAlerts(alerts);
    const sentences = listed.map((alert) => {
        const text = [alertText(alert, now), alertDetail(alert)].filter((part) => part !== null).join(', ');

        return alert.agent === undefined ? text : `${alert.agent}: ${text}`;
    });

    if (hidden > 0) {
        sentences.push(i18next.t('processes:alert.more', { count: hidden }));
    }

    return [...sentences, i18next.t('processes:alert.whereToAct')].join('. ');
}

export function volumeText({ free, total, folder }: VolumeAlert): string {
    return i18next.t('processes:volume.low', { free: formatBytes(free), total: formatBytes(total), folder });
}

export type AlertAction = 'interrupt' | 'terminate' | 'show' | 'resume';

/* The button that fits the signal. None of them does anything until a person presses it. */
export function alertActions(alert: ProcessAlert): AlertAction[] {
    switch (alert.kind) {
        case 'silent':
            return ['interrupt'];
        case 'busy-after-turn':
            return ['show', 'terminate'];
        case 'memory':
            return ['show'];
        case 'agent-gone':
            return ['resume'];
        case 'orphan':
        case 'probe-hung':
            return ['terminate'];
    }
}

export function actionLabel(action: AlertAction): string {
    return i18next.t(`processes:action.${action}`);
}

export function groupTitle(group: ProcessGroup, titles: ReadonlyMap<string, string>): string {
    // A session no node stands for, such as a launch, is named by the daemon.
    if (group.label !== undefined) {
        return group.label;
    }
    const title = group.nodeId === null ? undefined : titles.get(group.nodeId);
    return title ?? i18next.t(`processes:group.${group.kind}`);
}

export function alertPlacement(alert: ProcessAlert, groups: readonly ProcessGroup[]): string | null {
    const byNode = alert.nodeId === null ? undefined : groups.find((group) => group.nodeId === alert.nodeId);
    if (byNode !== undefined) {
        return byNode.id;
    }
    const byProcess =
        alert.pid === null ? undefined : groups.find((group) => group.processes.some((row) => row.pid === alert.pid && row.startTime === alert.startTime));
    return byProcess?.id ?? null;
}
