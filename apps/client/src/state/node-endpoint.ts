import { nodeChats } from '@ruimte/contracts';
import type { CanvasNode } from '@/state/canvas';
import { useDocument } from '@/state/document';
import { endpointOfNode } from '@/state/keys';
import { nodesOfView, useViewNodes } from '@/state/view-nodes';
import { currentEndpointId } from './current-endpoint';

/*
 * The machine a node or a view of the open project runs on, for code that has no subtree to ask:
 * the one a node names, else the workspace's. A view of its own always runs on the workspace's machine.
 */
export function endpointOfNodeId(nodeId: string): string {
    const node = nodeOfId(nodeId);
    return node === undefined ? currentEndpointId() : endpointOfNode(node, currentEndpointId());
}

/* The machine a node of the open project names, by the daemon's id; undefined for one that runs on the workspace's machine. */
export function machineOfNodeId(nodeId: string): string | undefined {
    return nodeOfId(nodeId)?.machine;
}

/* The same machine for a render, which follows a node that comes, goes or moves. */
export function useMachineOfNodeId(nodeId: string): string | undefined {
    return useViewNodes(() => machineOfNodeId(nodeId));
}

/* A later chat of a design has no node of its own, and runs where the design does. */
function nodeOfId(nodeId: string): CanvasNode | undefined {
    for (const view of useDocument.getState().views) {
        const node = nodesOfView(view).find((candidate) => candidate.id === nodeId || nodeChats(candidate).some((chat) => chat.id === nodeId));
        if (node !== undefined) {
            return node;
        }
    }
    return undefined;
}
