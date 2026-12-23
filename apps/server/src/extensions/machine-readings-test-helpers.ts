import { EMPTY_TOTALS, UsageProviderSchema, type ProcessGroup, type ProcessRow, type ProviderInfo } from '@ruimte/contracts';
import { HOLDS } from '../../../../extensions/poc/contract/contract/project.ts';
import type { ExtensionProcessesPort, ExtensionUsagePort } from './calls/call.ts';

const OTHER_PROJECT = 'project-elsewhere';

function row(pid: number, name: string, cpu: number, memory: number): ProcessRow {
    return {
        pid,
        startTime: pid,
        ppid: 1,
        name,
        path: `/secret/place/${name}`,
        readable: true,
        cpu,
        memory,
        diskRead: null,
        diskWrite: null,
        family: null,
        depth: 0
    };
}

function group(id: string, held: Partial<ProcessGroup>): ProcessGroup {
    return { id, kind: 'chat', nodeId: id, cpu: 1, memory: 1, diskRead: null, diskWrite: null, processes: [], hidden: 0, ...held };
}

/* What the machine measured of `HOLDS`, among what an extension may not read: paths, another project and what stands in none. */
export function heldProcesses(projectId: string): ExtensionProcessesPort {
    const { processes, alerts } = HOLDS;
    const [shown] = processes.nodes;
    const [alert] = alerts;
    const [first] = shown!.processes;

    return {
        reading: () => ({
            at: processes.at,
            scope: 'ruimte',
            machine: {
                cores: 4,
                cpu: processes.cpu,
                memoryUsed: processes.memoryUsed,
                memoryTotal: processes.memoryTotal,
                diskRead: null,
                diskWrite: null,
                diskFree: null,
                diskTotal: null
            },
            groups: [
                group(shown!.node.id, {
                    projectId,
                    cpu: shown!.cpu,
                    memory: shown!.memory,
                    processes: [row(201, 'node', 10, 1024), row(first!.pid, first!.name, first!.cpu!, first!.memory!)]
                }),
                group('chat-elsewhere', { projectId: OTHER_PROJECT }),
                group('daemon', { kind: 'daemon', nodeId: null })
            ],
            fine: null,
            coarse: null,
            reset: false
        }),
        alerts: () => [
            { id: 'one', kind: alert!.kind, nodeId: alert!.node.id, pid: 200, startTime: 200, name: alert!.process, since: alert!.since, value: alert!.value },
            { id: 'two', kind: 'memory', nodeId: 'chat-elsewhere', pid: 300, startTime: 300, name: 'node', since: 1000, value: 1 },
            { id: 'three', kind: 'probe-hung', nodeId: null, pid: null, startTime: null, name: null, since: 1000, value: null }
        ]
    };
}

/* What the CLIs of the machine used in `HOLDS`, among what an extension may not read: accounts and other projects. */
export function heldUsage(projectId: string): ExtensionUsagePort {
    const { usage, limits, providers } = HOLDS;
    const totalsOf = (tokens: number) => ({ ...EMPTY_TOTALS, input: tokens });

    return {
        today: () => usage.to,
        summary: async (from, to) => ({
            from,
            to,
            resolution: 'day',
            timeZone: 'UTC',
            buckets: [],
            // The other way around than the answer, which puts the most used model first.
            models: usage.models.toReversed().map(({ provider, model, tokens, costUsd }) => ({
                provider: UsageProviderSchema.parse(provider),
                model,
                totals: totalsOf(tokens),
                costUsd,
                priceBasis: costUsd === null ? 'unknown' : 'exact',
                pricedAs: null
            })),
            projects: [
                { folder: '/secret/other', name: 'Other', projectId: OTHER_PROJECT, byProvider: {}, totals: totalsOf(10), costUsd: 0 },
                { folder: '/work', name: 'Shop', projectId, byProvider: {}, totals: totalsOf(usage.project.tokens), costUsd: usage.project.costUsd }
            ],
            sessions: usage.sessions,
            scan: { at: 0, files: 0, changedFiles: 0, durationMs: 0, running: false, failed: false },
            pricing: { source: 'none', fetchedAt: null, models: 0 },
            rate: null,
            roots: []
        }),
        limits: () => ({
            providers: limits.map(({ provider, plan, windows }) => ({
                kind: UsageProviderSchema.parse(provider),
                plan,
                checkedAt: 0,
                source: 'probe',
                windows: windows.map((window) => ({ id: 'session', kind: 'session', durationMs: null, ...window })),
                cost: null,
                unavailable: null
            }))
        }),
        providers: async () => [
            ...providers.map(
                ({ id, name, models }) =>
                    ({ kind: id, name, installed: true, models: models.map((model) => ({ slug: model.id, name: model.name })) }) as ProviderInfo
            ),
            { kind: 'grok', name: 'Grok', installed: false, models: [] as ProviderInfo['models'] } as ProviderInfo
        ]
    };
}
