import type { ProjectView } from '@ruimte/contracts';
import { useEffect, useRef } from 'react';
import { shallow } from 'zustand/shallow';
import { endpointById, endpointIdOfMachine, useEndpoints } from '@/state/endpoints';
import { useViewNodes, type NodesOfView } from '@/state/view-nodes';
import { pool } from '@/transport';

/* The machines other than the workspace's that a node of the project runs on, each once. */
function machinesOfNodes(views: readonly ProjectView[], nodesOf: NodesOfView, workspaceEndpointId: string): string[] {
    const machines = new Set<string>();
    for (const view of views) {
        for (const node of nodesOf(view)) {
            const endpointId = node.machine === undefined ? undefined : endpointIdOfMachine(node.machine);
            if (endpointId !== undefined && endpointId !== workspaceEndpointId) {
                machines.add(endpointId);
            }
        }
    }
    return [...machines].sort();
}

/* Leaves a hold on exactly these machines. One this client has no row for yet is taken when the row comes. */
function holdExactly(held: Map<string, () => void>, machines: readonly string[]): void {
    for (const [id, release] of [...held]) {
        if (!machines.includes(id)) {
            release();
            held.delete(id);
        }
    }

    for (const id of machines) {
        const endpoint = endpointById(id);

        if (endpoint && !held.has(id)) {
            held.set(id, pool.hold(endpoint));
            pool.retry(id, 'person');
        }
    }
}

/*
 * Called once by the workspace: one hold on the link of every machine a node of the open project runs
 * on, for as long as the workspace lives. A node draws from its own machine, so its link has to be up
 * while the node is on the canvas, whichever view is in front. Nothing else may keep a link up for a node.
 */
export function useRemoteHolds(workspaceId: string): void {
    const machines = useViewNodes((views, nodesOf) => machinesOfNodes(views, nodesOf, workspaceId), shallow);
    // A row that turns up later (the account list arrives after the project) is held from then on.
    const rows = useEndpoints((state) => state.endpoints);
    const held = useRef(new Map<string, () => void>());

    useEffect(() => holdExactly(held.current, machines), [machines, rows]);

    useEffect(() => {
        const holds = held.current;

        return () => holdExactly(holds, []);
    }, []);
}
