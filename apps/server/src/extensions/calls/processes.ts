import { ExtensionRefusal } from '../refusal.ts';
import type { ProjectCallHandlers } from './call.ts';

const DEFAULT_PROCESSES = 5;

/*
 * Only the nodes of the project of the call, and of a process its pid and its name: a path tells what else is on the
 * machine, and a command line or an environment may hold a secret, so neither crosses.
 */
export const processesCalls: ProjectCallHandlers<'processes'> = {
    'processes.list': ({ machine, projectId }, { limit = DEFAULT_PROCESSES } = {}) => {
        const reading = machine.processes().reading();

        if (reading === null) {
            throw new ExtensionRefusal('unavailable', 'This machine does not measure its processes');
        }

        return {
            at: reading.at,
            cpu: reading.machine.cpu,
            memoryUsed: reading.machine.memoryUsed,
            memoryTotal: reading.machine.memoryTotal,
            nodes: reading.groups.flatMap((group) => {
                if (group.nodeId === null || group.projectId !== projectId) {
                    return [];
                }

                const processes = group.processes.toSorted((left, right) => (right.cpu ?? 0) - (left.cpu ?? 0));

                return [
                    {
                        node: { id: group.nodeId },
                        cpu: group.cpu,
                        memory: group.memory,
                        processes: processes.slice(0, limit).map(({ pid, name, cpu, memory }) => ({ pid, name, cpu, memory })),
                        more: Math.max(0, processes.length - limit) + group.hidden
                    }
                ];
            })
        };
    },
    'processes.alerts': ({ machine, projectId }) =>
        machine
            .processes()
            .alerts()
            .flatMap(({ kind, nodeId, name, since, value }) =>
                // A probe that hangs is the machine's own and stands in no project.
                kind !== 'probe-hung' && nodeId !== null && machine.projects().projectOfNode(nodeId) === projectId
                    ? [{ node: { id: nodeId }, kind, process: name, since, value }]
                    : []
            )
};
