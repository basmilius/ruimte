import type { AgentStatus, ProcessAlert, ProcessAlertKind } from '@ruimte/contracts';

/*
 * When an agent is stuck, judged by laying the hook status beside the measurements of its own tree.
 * Neither says it alone: an idle Claude burns 2 to 4% of a core, and a busy one is silent for minutes
 * while a tool runs. What gives it away is the two disagreeing. Every rule ends at a person with a
 * button; nothing here kills anything, and a measurement that failed never raises a warning.
 */

/* Starting values, not yet calibrated on real sessions with `scripts/calibrate-processes.ts`; they live here and nowhere else. */
export const STUCK_THRESHOLDS = {
    /* Running by the hooks, no hook event for this long. */
    silentAfterMs: 10 * 60_000,
    /* The CPU a silent tree may use when no idle stretch of its own was measured, percent of one core. */
    silentCpuFloor: 5,
    /* How far above its own idle baseline a tree may still count as silent. */
    silentBaselineMargin: 1.5,
    /* Bytes read and written together over the whole silent stretch. */
    silentDiskBytes: 1024 * 1024,
    /* Idle by the hooks, and one process above this share of a core... */
    busyCpu: 80,
    /* ...for this long. */
    busyForMs: 60_000,
    memoryBytes: 2 * 1024 ** 3,
    memoryGrowthBytes: 512 * 1024 ** 2,
    memoryGrowthWindowMs: 60_000,
    /* A hook that was sent a moment before the reading may name an agent the reading could not see yet. */
    agentGoneGraceMs: 5000,
    /* Twice the longest timeout of what the daemon starts: a git read, a one-shot run of an agent CLI, and the update of one. */
    hungGitMs: 2 * 5 * 60_000,
    hungAgentMs: 2 * 3 * 60_000,
    hungUpdateMs: 2 * 10 * 60_000,
    /* How far a series may fall short of a window and still cover it, since readings never land on the millisecond. */
    coverageSlackMs: 2000
} as const;

export type StuckThresholds = { [K in keyof typeof STUCK_THRESHOLDS]: number };

export interface AgentState {
    kind: string;
    status: AgentStatus;
    /* The last hook event that changed what the agent says, or the last event of a chat. */
    updatedAt: number;

    /* The last sign of life, a hook event that changed nothing included. */
    heardAt: number;

    /* Whether the CLI says goodbye with SessionEnd; without it a clean exit and a crash look the same. */
    reportsEnd: boolean;
    /* A chat whose open turn already told the person its CLI went quiet; the silent warning would say it twice. */
    quietNoted?: boolean;
}

export interface ObservedProcess {
    identity: string;
    pid: number;
    startTime: number;
    ppid: number;
    name: string;
    ownFamily: string | null;
    /* The command it runs, null when that could not be read. */
    args: readonly string[] | null;
    readable: boolean;
    /* Percent of one core over the interval, null when it could not be measured. */
    cpu: number | null;
    memory: number | null;
    /* Bytes per second, read and written. */
    disk: number | null;
}

export interface ObservedGroup {
    nodeId: string;
    kind: 'terminal' | 'chat';
    agent: AgentState | null;
    processes: ObservedProcess[];
}

export interface Observation {
    at: number;
    /* The awake time since the observation before; null for the first one. */
    durationMs: number | null;
    /* How long the machine has been awake in all, a clock that stands still while it sleeps. */
    awakeMs: number;
    groups: ObservedGroup[];
    daemonPid: number;
    /* The daemon and what it started that is not a node, a parent before its children. */
    daemon: ObservedProcess[];
    /* The parent of every process alive now, by identity. */
    alive: Map<string, number>;
    /* Processes under launchd whose environment names a session this daemon no longer runs. */
    strays: { process: ObservedProcess; nodeId: string }[];
}

interface NodePoint {
    at: number;
    durationMs: number;
    cpu: number | null;
    disk: number | null;
    spawned: boolean;
}

interface ProcessPoint {
    at: number;
    durationMs: number;
    cpu: number | null;
    memory: number | null;
}

type Raise = (alert: Omit<ProcessAlert, 'id'>, identity: string | null, stamp: number | null) => void;

const LAUNCHD_PID = 1;
const IDLE_BASELINE_POINTS = 30;
const AGENT_KINDS = new Set(['claude', 'codex', 'antigravity', 'copilot', 'grok']);

/* The points that cover the last `windowMs`, or null when the series does not reach back that far. */
function covering<T extends { at: number; durationMs: number }>(points: readonly T[], at: number, windowMs: number, slackMs: number): T[] | null {
    const start = at - windowMs;
    const inside = points.filter((point) => point.at > start);
    const first = inside[0];
    if (first === undefined || first.at - first.durationMs > start + slackMs) {
        return null;
    }
    return inside;
}

function weighted(points: readonly { durationMs: number; value: number }[]): number {
    const total = points.reduce((sum, point) => sum + point.durationMs, 0);
    return total === 0 ? 0 : points.reduce((sum, point) => sum + point.value * point.durationMs, 0) / total;
}

/* The command of a git call, past the options git takes before it; `-c` and `-C` bring a value of their own. */
function gitCommandOf(args: readonly string[]): string | undefined {
    let at = 1;

    while (args[at]?.startsWith('-')) {
        at += args[at] === '-c' || args[at] === '-C' ? 2 : 1;
    }

    return args[at];
}

function alertId(kind: ProcessAlertKind, nodeId: string | null, identity: string | null): string {
    return `${kind}:${nodeId ?? ''}:${identity ?? ''}`;
}

export class StuckJudge {
    private readonly thresholds: StuckThresholds;
    private readonly nodeSeries = new Map<string, NodePoint[]>();
    private readonly idleSeries = new Map<string, { durationMs: number; value: number }[]>();
    private readonly processSeries = new Map<string, ProcessPoint[]>();
    private readonly members = new Map<string, Map<string, ObservedProcess>>();
    /* What was inside a node that ended, with the moment it was last seen there. */
    private readonly leftBehind = new Map<string, { process: ObservedProcess; nodeId: string; since: number | null }>();
    private readonly memorySince = new Map<string, number>();
    /* The awake clock at the last observation without a process the daemon started, so it was awake for no longer than since then. */
    private readonly bornAfter = new Map<string, number>();
    private lastAwakeMs: number | null = null;
    /* A dismissed warning stays quiet until the hook status of its node moves on, and a silent one until its agent is heard again. */
    private readonly dismissed = new Map<string, number | null>();
    private readonly stamps = new Map<string, number | null>();

    constructor(thresholds: StuckThresholds = STUCK_THRESHOLDS) {
        this.thresholds = thresholds;
    }

    /* After a sleep, the series say nothing about the stretch the machine was away. What a node held still counts. */
    reset(): void {
        this.nodeSeries.clear();
        this.idleSeries.clear();
        this.processSeries.clear();
        this.memorySince.clear();
    }

    dismiss(id: string): void {
        if (this.stamps.has(id)) {
            this.dismissed.set(id, this.stamps.get(id) ?? null);
        }
    }

    observe(observation: Observation): ProcessAlert[] {
        const alerts: { alert: ProcessAlert; stamp: number | null }[] = [];
        const raise: Raise = (alert, identity, stamp) => {
            alerts.push({ alert: { id: alertId(alert.kind, alert.nodeId, identity), ...alert }, stamp });
        };

        this.collectLeftBehind(observation);
        for (const group of observation.groups) {
            this.record(observation, group);
            this.judgeGroup(observation, group, raise);
        }
        this.trackBirths(observation);
        const allowed = new Map<number, number>();
        for (const process of observation.daemon) {
            this.recordProcess(observation, process);
            this.judgeMemory(observation, process, null, raise);
            this.judgeHung(observation, process, allowed, raise);
        }
        this.judgeOrphans(observation, raise);
        this.prune(observation);

        this.stamps.clear();
        const visible: ProcessAlert[] = [];
        for (const { alert, stamp } of alerts) {
            this.stamps.set(alert.id, stamp);
            if (this.dismissed.has(alert.id) && this.dismissed.get(alert.id) === stamp) {
                continue;
            }
            this.dismissed.delete(alert.id);
            visible.push(alert);
        }
        for (const id of [...this.dismissed.keys()]) {
            if (!this.stamps.has(id)) {
                this.dismissed.delete(id);
            }
        }
        return visible.sort((a, b) => a.id.localeCompare(b.id));
    }

    private trackBirths(observation: Observation): void {
        const present = new Set(observation.daemon.map((process) => process.identity));

        for (const identity of this.bornAfter.keys()) {
            if (!present.has(identity)) {
                this.bornAfter.delete(identity);
            }
        }

        // What runs at the first observation started at an unknown point, and keeps its age by the clock.
        for (const identity of present) {
            if (!this.bornAfter.has(identity)) {
                this.bornAfter.set(identity, this.lastAwakeMs ?? Number.NEGATIVE_INFINITY);
            }
        }

        this.lastAwakeMs = observation.awakeMs;
    }

    private collectLeftBehind(observation: Observation): void {
        const live = new Set(observation.groups.map((group) => group.nodeId));
        for (const [nodeId, processes] of this.members) {
            if (live.has(nodeId)) {
                continue;
            }
            for (const [identity, process] of processes) {
                this.leftBehind.set(identity, { process, nodeId, since: null });
            }
            this.members.delete(nodeId);
        }
    }

    private record(observation: Observation, group: ObservedGroup): void {
        const previous = this.members.get(group.nodeId);
        const spawned = previous !== undefined && group.processes.some((process) => !previous.has(process.identity));
        this.members.set(group.nodeId, new Map(group.processes.map((process) => [process.identity, process])));
        for (const process of group.processes) {
            this.recordProcess(observation, process);
        }
        if (observation.durationMs === null) {
            return;
        }
        const measured = group.processes.every((process) => process.readable && process.cpu !== null && process.disk !== null);
        const point: NodePoint = {
            at: observation.at,
            durationMs: observation.durationMs,
            cpu: measured ? group.processes.reduce((sum, process) => sum + (process.cpu ?? 0), 0) : null,
            disk: measured ? group.processes.reduce((sum, process) => sum + (process.disk ?? 0), 0) : null,
            spawned
        };
        const series = this.nodeSeries.get(group.nodeId) ?? [];
        series.push(point);
        this.nodeSeries.set(group.nodeId, series);
        if (group.agent?.status === 'idle' && point.cpu !== null && !spawned && group.agent.updatedAt <= observation.at - observation.durationMs) {
            const idle = this.idleSeries.get(group.nodeId) ?? [];
            idle.push({ durationMs: point.durationMs, value: point.cpu });
            this.idleSeries.set(group.nodeId, idle.slice(-IDLE_BASELINE_POINTS));
        }
    }

    private recordProcess(observation: Observation, process: ObservedProcess): void {
        if (observation.durationMs === null) {
            return;
        }
        const series = this.processSeries.get(process.identity) ?? [];
        series.push({ at: observation.at, durationMs: observation.durationMs, cpu: process.cpu, memory: process.memory });
        this.processSeries.set(process.identity, series);
    }

    private judgeGroup(observation: Observation, group: ObservedGroup, raise: Raise): void {
        const agent = group.agent;
        const stamp = agent?.updatedAt ?? null;
        const agentProcess = agent === null ? undefined : group.processes.find((process) => process.ownFamily === agent.kind);
        if (agent?.status === 'running' && agent.quietNoted !== true) {
            this.judgeSilent(observation, group, agent, agentProcess, raise);
        }
        if (agent !== null && (agent.status === 'idle' || agent.status === 'needs-you')) {
            this.judgeBusyAfterTurn(observation, group, agent, raise);
        }
        for (const process of group.processes) {
            this.judgeMemory(observation, process, group.nodeId, raise, stamp);
        }
        if (
            group.kind === 'terminal' &&
            agent !== null &&
            agent.reportsEnd &&
            (agent.status === 'running' || agent.status === 'needs-you') &&
            observation.at - agent.updatedAt >= this.thresholds.agentGoneGraceMs &&
            group.processes.length > 0 &&
            group.processes.every((process) => process.readable) &&
            agentProcess === undefined
        ) {
            raise({ kind: 'agent-gone', nodeId: group.nodeId, pid: null, startTime: null, name: agent.kind, since: agent.updatedAt, value: null }, null, stamp);
        }
    }

    private judgeSilent(observation: Observation, group: ObservedGroup, agent: AgentState, agentProcess: ObservedProcess | undefined, raise: Raise): void {
        const limits = this.thresholds;
        const { at } = observation;
        if (at - agent.heardAt < limits.silentAfterMs) {
            return;
        }
        const points = covering(this.nodeSeries.get(group.nodeId) ?? [], at, limits.silentAfterMs, limits.coverageSlackMs);
        if (points === null || !points.every((point) => point.cpu !== null && point.disk !== null && !point.spawned)) {
            return;
        }
        const cpu = weighted(points.map((point) => ({ durationMs: point.durationMs, value: point.cpu! })));
        const diskBytes = points.reduce((sum, point) => sum + (point.disk! * point.durationMs) / 1000, 0);
        const idle = this.idleSeries.get(group.nodeId);
        const ceiling = idle && idle.length > 0 ? Math.max(weighted(idle) * limits.silentBaselineMargin, 1) : limits.silentCpuFloor;
        if (cpu > ceiling || diskBytes > limits.silentDiskBytes) {
            return;
        }
        const target = agentProcess ?? group.processes[0];
        raise(
            {
                kind: 'silent',
                nodeId: group.nodeId,
                pid: target?.pid ?? null,
                startTime: target?.startTime ?? null,
                name: target?.name ?? null,
                since: agent.heardAt,
                value: cpu
            },
            null,
            agent.heardAt
        );
    }

    private judgeBusyAfterTurn(observation: Observation, group: ObservedGroup, agent: AgentState, raise: Raise): void {
        const limits = this.thresholds;
        for (const process of group.processes) {
            const points = covering(this.processSeries.get(process.identity) ?? [], observation.at, limits.busyForMs, limits.coverageSlackMs);
            if (points === null || !points.every((point) => point.cpu !== null && point.cpu >= limits.busyCpu)) {
                continue;
            }
            const start = points[0]!.at - points[0]!.durationMs;
            // The stretch has to lie after the turn ended, or the work of the turn itself counts.
            if (start < agent.updatedAt - limits.coverageSlackMs) {
                continue;
            }
            const cpu = weighted(points.map((point) => ({ durationMs: point.durationMs, value: point.cpu! })));
            raise(
                {
                    kind: 'busy-after-turn',
                    nodeId: group.nodeId,
                    pid: process.pid,
                    startTime: process.startTime,
                    name: process.name,
                    since: Math.max(start, agent.updatedAt),
                    value: cpu
                },
                process.identity,
                agent.updatedAt
            );
        }
    }

    private judgeMemory(observation: Observation, process: ObservedProcess, nodeId: string | null, raise: Raise, stamp: number | null = null): void {
        const limits = this.thresholds;
        if (process.memory === null) {
            return;
        }
        const alert = { kind: 'memory' as const, nodeId, pid: process.pid, startTime: process.startTime, name: process.name, value: process.memory };
        if (process.memory >= limits.memoryBytes) {
            const since = this.memorySince.get(process.identity) ?? observation.at;
            this.memorySince.set(process.identity, since);
            raise({ ...alert, since }, process.identity, stamp);
            return;
        }
        this.memorySince.delete(process.identity);
        const earlier = (this.processSeries.get(process.identity) ?? []).find(
            (point) => point.at < observation.at && point.at >= observation.at - limits.memoryGrowthWindowMs && point.memory !== null
        );
        if (earlier !== undefined && process.memory - earlier.memory! >= limits.memoryGrowthBytes) {
            raise({ ...alert, since: earlier.at }, process.identity, stamp);
        }
    }

    /* How long a process the daemon starts may run before it hangs; null for one the daemon has no such limit for. */
    private hungLimitOf(process: ObservedProcess): number | null {
        const limits = this.thresholds;
        if (process.name === 'git') {
            // A clone takes as long as the repository is large, and the person who started it follows it and can cancel it.
            return gitCommandOf(process.args ?? []) === 'clone' ? Number.POSITIVE_INFINITY : limits.hungGitMs;
        }
        if (process.ownFamily === null || !AGENT_KINDS.has(process.ownFamily)) {
            return null;
        }
        return process.args?.includes('update') === true ? limits.hungUpdateMs : limits.hungAgentMs;
    }

    /* `allowed` holds the time each process judged before this one may take, which what it started may take as well. */
    private judgeHung(observation: Observation, process: ObservedProcess, allowed: Map<number, number>, raise: Raise): void {
        if (process.pid === observation.daemonPid || process.startTime === 0) {
            return;
        }
        const own = this.hungLimitOf(process);
        const limit = Math.max(own ?? 0, allowed.get(process.ppid) ?? 0);
        allowed.set(process.pid, limit);
        // A process that slept along with the machine did not hang, so only the time it was awake counts.
        const awakeMs = observation.awakeMs - (this.bornAfter.get(process.identity) ?? Number.NEGATIVE_INFINITY);
        const age = Math.min(observation.at - process.startTime / 1000, awakeMs);
        if (own !== null && age > limit) {
            raise(
                {
                    kind: 'probe-hung',
                    nodeId: null,
                    pid: process.pid,
                    startTime: process.startTime,
                    name: process.name,
                    since: process.startTime / 1000,
                    value: age
                },
                process.identity,
                null
            );
        }
    }

    private judgeOrphans(observation: Observation, raise: Raise): void {
        for (const [identity, entry] of this.leftBehind) {
            const parent = observation.alive.get(identity);
            if (parent === undefined) {
                this.leftBehind.delete(identity);
                continue;
            }
            if (parent !== LAUNCHD_PID) {
                continue;
            }
            entry.since ??= observation.at;
            const { process } = entry;
            raise(
                { kind: 'orphan', nodeId: entry.nodeId, pid: process.pid, startTime: process.startTime, name: process.name, since: entry.since, value: null },
                identity,
                null
            );
        }
        for (const { process, nodeId } of observation.strays) {
            if (this.leftBehind.has(process.identity)) {
                continue;
            }
            raise(
                { kind: 'orphan', nodeId, pid: process.pid, startTime: process.startTime, name: process.name, since: process.startTime / 1000, value: null },
                process.identity,
                null
            );
        }
    }

    private prune(observation: Observation): void {
        const keepMs = Math.max(this.thresholds.silentAfterMs, this.thresholds.busyForMs, this.thresholds.memoryGrowthWindowMs) + 10 * 60_000;
        const horizon = observation.at - keepMs;
        for (const [identity, series] of this.processSeries) {
            const kept = series.filter((point) => point.at > horizon);
            if (!observation.alive.has(identity) || kept.length === 0) {
                this.processSeries.delete(identity);
            } else {
                this.processSeries.set(identity, kept);
            }
        }
        const live = new Set(observation.groups.map((group) => group.nodeId));
        for (const [nodeId, series] of this.nodeSeries) {
            if (!live.has(nodeId)) {
                this.nodeSeries.delete(nodeId);
                this.idleSeries.delete(nodeId);
            } else {
                this.nodeSeries.set(
                    nodeId,
                    series.filter((point) => point.at > horizon)
                );
            }
        }
        for (const identity of this.memorySince.keys()) {
            if (!observation.alive.has(identity)) {
                this.memorySince.delete(identity);
            }
        }
    }
}
