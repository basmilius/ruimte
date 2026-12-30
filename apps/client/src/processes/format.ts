import { formatDuration, formatBytes as bytesOf, formatPercent as percentOf } from '@adecore/ui/format';
import type { ProcessAlert, ProcessGroup, ProcessPoint, VolumeAlert } from '@ruimte/contracts';
import i18next from 'i18next';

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
            return i18next.t('processes:alert.silent', { elapsed: formatDuration(now - alert.since) });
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

/* What helps a person find the process: its pid, and how long it has been busy where the sentence does not say so. */
export function alertDetail(alert: ProcessAlert, now: number): string | null {
    const parts = [
        alert.kind === 'busy-after-turn' ? i18next.t('processes:alert.lasting', { elapsed: formatDuration(now - alert.since) }) : null,
        alert.pid === null ? null : i18next.t('processes:alert.pid', { pid: alert.pid })
    ].filter((part) => part !== null);

    return parts.length === 0 ? null : parts.join(' · ');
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
